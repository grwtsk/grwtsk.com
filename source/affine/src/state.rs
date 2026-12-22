//! One logical source alphabet, compact storage for legal band combinations.
use crate::codec::Layout;

pub const PITCHES: usize = 21;
pub const MAX_ZEROS: usize = 6_000_000;
// Upper bound on user slots in one browser instance. Includes inactive slots.
pub const MAX_USERS: usize = 4096;

/// Code zero is idle. With no inputs the sole possible state needs no bits.
pub fn width(zeros: usize, users: usize) -> usize {
    debug_assert!(zeros <= MAX_ZEROS && users <= MAX_USERS);
    usize::BITS as usize - (zeros + users).leading_zeros() as usize
}

pub struct Frame {
    pub offset: usize,
    pub count: usize,
    layout: Layout,
    ranks: [u32; PITCHES],
    pub packed: Vec<u8>,
}

impl Frame {
    pub fn empty() -> Self {
        Self::encode(Layout::new(&[], &[], 0, 0).unwrap(), 0, 0, &[0; PITCHES]).unwrap()
    }

    /// Workers transfer only spectral digits. No worker needs the current
    /// number or values of the stage's user inputs.
    pub fn encode(layout: Layout, offset: usize, count: usize, ranks: &[u32]) -> Option<Self> {
        let ranks = ranks.try_into().ok()?;
        let packed = layout.encode(&ranks, &[])?;
        Some(Self {
            offset,
            count,
            layout,
            ranks,
            packed,
        })
    }

    pub fn bits(&self, users: usize) -> usize {
        self.layout.bits(users)
    }
}

pub struct Inputs {
    pub live: Frame,
    users: Vec<Option<f64>>,
    pub snapshot: Vec<u8>,
}

impl Inputs {
    pub fn new() -> Self {
        Self {
            live: Frame::empty(),
            users: Vec::new(),
            snapshot: Vec::new(),
        }
    }

    pub fn len(&self) -> usize {
        self.users.len()
    }

    pub fn resize(&mut self, users: usize) -> bool {
        if users > MAX_USERS {
            return false;
        }
        self.users.resize(users, None);
        true
    }

    /// Spectral frames use global ranks internally. The live word addresses
    /// the eligible interval locally, so sliding past a million zeros does
    /// not require a million addresses for a two-ordinate window.
    pub fn address(&self, band: usize) -> u32 {
        if band < PITCHES {
            let rank = self.live.ranks[band] as usize;
            if rank == 0 {
                return 0;
            }
            (self.len() + rank - self.live.offset) as u32
        } else {
            let channel = band - PITCHES;
            self.read(channel).map_or(0, |_| channel as u32 + 1)
        }
    }

    pub fn select(&mut self, layout: Layout, offset: usize, count: usize, data: &[u8]) -> bool {
        let Some((ranks, _)) = layout.decode(data, 0) else {
            return false;
        };
        self.live = Frame {
            offset,
            count,
            layout,
            ranks,
            packed: data.to_vec(),
        };
        true
    }

    pub fn user(&mut self, index: usize, value: Option<f64>) -> bool {
        if value.is_some_and(|v| !v.is_finite()) {
            return false;
        }
        let Some(slot) = self.users.get_mut(index) else {
            return false;
        };
        *slot = value;
        true
    }

    pub fn read(&self, index: usize) -> Option<f64> {
        self.users.get(index).copied().flatten()
    }

    /// Write flags into the packed selection and values into a separate
    /// numeric payload. NaN is a staging sentinel only. Active zero is valid.
    pub fn capture(&mut self, values: &mut [f64]) {
        let flags: Vec<bool> = self.users.iter().map(Option::is_some).collect();
        for (slot, value) in values.iter_mut().zip(&self.users) {
            *slot = value.unwrap_or(f64::NAN);
        }
        self.snapshot = self.live.layout.encode(&self.live.ranks, &flags).unwrap();
    }

    /// Validate the entire record before changing the live selection.
    pub fn restore(
        &mut self,
        layout: Layout,
        offset: usize,
        count: usize,
        data: &[u8],
        values: &[f64],
    ) -> bool {
        if values.len() > MAX_USERS {
            return false;
        }
        let Some((ranks, flags)) = layout.decode(data, values.len()) else {
            return false;
        };
        let mut users = Vec::with_capacity(values.len());
        for (flag, &v) in flags.iter().zip(values) {
            match (flag, v) {
                (true, value) if value.is_finite() => users.push(Some(value)),
                (false, value) if value.is_nan() => users.push(None),
                _ => return false,
            }
        }
        let Some(frame) = Frame::encode(layout, offset, count, &ranks) else {
            return false;
        };
        self.live = frame;
        self.users = users;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_width_includes_every_reserved_input_and_idle() {
        assert_eq!(width(0, 0), 0);
        for users in [0, 1, 4, 11, 128, MAX_USERS] {
            for bits in 0..=22 {
                let total = 1 << bits;
                if total > users {
                    assert_eq!(width(total - users - 1, users), bits);
                    assert_eq!(width(total - users, users), bits + 1);
                }
            }
        }
        assert_eq!(width(MAX_ZEROS, MAX_USERS), 23);
    }

    #[test]
    fn resize_and_worker_select_preserve_live_values_and_remove_dropped_channels() {
        let mut s = Inputs::new();
        let z: Vec<_> = (0..100).map(|i| i as f64).collect();
        let layout = Layout::new(&z, &[100.; 20], 98, 2).unwrap();
        let mut ranks = [0; PITCHES];
        ranks[0] = 100;
        let frame = Frame::encode(layout.clone(), 98, 2, &ranks).unwrap();
        assert!(s.resize(64));
        assert!(s.user(0, Some(-0.0)) && s.user(63, Some(0.875)));
        assert!(s.select(layout.clone(), 98, 2, &frame.packed));
        assert_eq!(s.address(0), 66);
        assert_eq!(s.address(PITCHES + 63), 64);
        assert_eq!(s.read(0).unwrap().to_bits(), (-0.0_f64).to_bits());
        assert!(!s.select(layout, 98, 2, &[3]));
        assert!(!s.resize(MAX_USERS + 1));
        assert_eq!(s.read(63), Some(0.875));
        assert!(s.resize(1));
        assert_eq!(s.address(0), 3);
        assert!(s.resize(64));
        assert_eq!(s.read(63), None);
    }

    #[test]
    fn recovery_requires_values_matching_the_flags() {
        let mut s = Inputs::new();
        assert!(s.resize(2) && s.user(1, Some(0.125)));
        let mut values = [0.; 2];
        s.capture(&mut values);
        assert_eq!(s.snapshot, [2]);
        assert!(s.user(1, Some(0.875)));
        let layout = Layout::new(&[], &[], 0, 0).unwrap();
        assert!(!s.restore(layout.clone(), 0, 0, &[1], &values));
        assert_eq!(s.read(1), Some(0.875));
        assert!(s.restore(layout, 0, 0, &[2], &values));
        assert_eq!(s.read(1), Some(0.125));
    }
}

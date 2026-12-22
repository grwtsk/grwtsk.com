//! The band index selects a destination. A tightly packed word at that
//! index selects its source. Zero is idle, even when a *value* is zero.
pub const PITCHES: usize = 21;
pub const USERS: usize = 4;
pub const BANDS: usize = PITCHES + USERS;
pub const MAX_ZEROS: usize = 6_000_000;
const BYTES: usize = (BANDS * width(MAX_ZEROS)).div_ceil(8);

/// There are count + USERS + 1 possible symbols, including idle.
/// The input capacity is bounded before this addition.
pub const fn width(count: usize) -> usize {
    usize::BITS as usize - (count + USERS).leading_zeros() as usize
}

#[derive(Clone)]
pub struct Frame {
    pub count: usize,
    bytes: [u8; BYTES],
}

impl Frame {
    pub fn empty() -> Self {
        Self {
            count: 0,
            bytes: [0; BYTES],
        }
    }

    pub fn encode(count: usize, ranks: &[u32]) -> Option<Self> {
        if count > MAX_ZEROS || ranks.len() != PITCHES {
            return None;
        }
        let mut frame = Self {
            count,
            ..Self::empty()
        };
        for (i, &rank) in ranks.iter().enumerate() {
            if rank as usize > count {
                return None;
            }
            if rank != 0 {
                frame.put(i, rank + USERS as u32);
            }
        }
        Some(frame)
    }

    pub fn packed(&self) -> &[u8] {
        &self.bytes[..(BANDS * width(self.count)).div_ceil(8)]
    }

    // Words may straddle byte boundaries. Bit zero is the least significant
    // bit of the first byte, including when the word has leading zeroes.
    fn put(&mut self, band: usize, address: u32) {
        let bits = width(self.count);
        debug_assert!(address < 1 << bits);
        for j in 0..bits {
            let i = band * bits + j;
            let mask = 1 << (i % 8);
            self.bytes[i / 8] =
                (self.bytes[i / 8] & !mask) | ((((address >> j) & 1) as u8) << (i % 8));
        }
    }

    pub fn address(&self, band: usize) -> u32 {
        if band >= BANDS {
            return 0;
        }
        let bits = width(self.count);
        let mut value = 0;
        for j in 0..bits {
            let i = band * bits + j;
            value |= u32::from((self.bytes[i / 8] >> (i % 8)) & 1) << j;
        }
        value
    }

    pub fn activity(&self) -> u32 {
        (0..BANDS).fold(0, |v, i| v | (u32::from(self.address(i) != 0) << i))
    }
}

pub struct Inputs {
    pub live: Frame,
    users: [Option<f64>; USERS],
}

impl Inputs {
    pub fn new() -> Self {
        Self {
            live: Frame::empty(),
            users: [None; USERS],
        }
    }

    /// A prefetched frame can replace only the spectral bands. Re-encode
    /// live controls at the incoming width, even during a pointer drag.
    pub fn select(&mut self, count: usize, data: &[u8]) -> bool {
        if count > MAX_ZEROS {
            return false;
        }
        let mut next = Frame {
            count,
            ..Frame::empty()
        };
        if data.len() != next.packed().len() {
            return false;
        }
        next.bytes[..data.len()].copy_from_slice(data);
        for i in 0..PITCHES {
            let a = next.address(i) as usize;
            if a != 0 && (a <= USERS || a > count + USERS) {
                return false;
            }
        }
        // The worker has no authority over the trailing control fields or padding.
        let first_user_bit = PITCHES * width(count);
        for i in first_user_bit..data.len() * 8 {
            if next.bytes[i / 8] & (1 << (i % 8)) != 0 {
                return false;
            }
        }
        for (i, input) in self.users.iter().enumerate() {
            if input.is_some() {
                next.put(PITCHES + i, i as u32 + 1);
            }
        }
        self.live = next;
        true
    }

    pub fn user(&mut self, index: usize, value: Option<f64>) -> bool {
        if index >= USERS || value.is_some_and(|v| !v.is_finite()) {
            return false;
        }
        self.users[index] = value;
        self.live.put(
            PITCHES + index,
            if value.is_some() { index as u32 + 1 } else { 0 },
        );
        true
    }

    pub fn read(&self, index: usize) -> Option<f64> {
        if index >= USERS {
            return None;
        }
        let address = self.live.address(PITCHES + index);
        self.users
            .get(address.checked_sub(1)? as usize)
            .copied()
            .flatten()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smallest_address_width_across_every_power_of_two() {
        for bits in 3..=22 {
            let n = (1 << bits) - USERS;
            assert_eq!(width(n - 1), bits);
            assert_eq!(width(n), bits + 1);
            assert_eq!(width(n + 1), bits + 1);
        }
        assert_eq!(width(0), 3);
        assert_eq!(width(MAX_ZEROS), 23);
    }
    #[test]
    fn leading_zeroes_and_cross_byte_fields_survive_width_changes() {
        let mut state = Inputs::new();
        for i in 0..USERS {
            assert!(state.user(i, Some(i as f64)));
        }
        assert_eq!(state.read(0), Some(0.0));
        for count in [
            0, 1, 3, 4, 27, 28, 59, 60, 123, 124, 252, 4091, 4092, MAX_ZEROS, 14,
        ] {
            let ranks: [u32; PITCHES] = std::array::from_fn(|i| match i % 3 {
                0 => 0,
                1 => count.min(1) as u32,
                _ => count as u32,
            });
            let frame = Frame::encode(count, &ranks).unwrap();
            assert!(state.select(frame.count, frame.packed()));
            for (i, rank) in ranks.iter().enumerate() {
                assert_eq!(
                    state.live.address(i),
                    if *rank == 0 { 0 } else { rank + USERS as u32 }
                );
            }
            for i in 0..USERS {
                assert_eq!(state.live.address(PITCHES + i), i as u32 + 1);
                assert_eq!(state.read(i), Some(i as f64));
            }
        }
        assert!(state.user(0, None));
        assert_eq!(state.read(0), None);
        assert!(!state.user(USERS, Some(4.0)));
    }

    #[test]
    fn invalid_addresses_do_not_replace_live_inputs() {
        let mut state = Inputs::new();
        state.user(1, Some(0.4));
        let mut invalid = Frame::encode(17, &[0; PITCHES]).unwrap();
        invalid.put(0, 1);
        assert!(!state.select(17, invalid.packed()));
        invalid.put(0, 0);
        invalid.put(PITCHES, 2);
        assert!(!state.select(17, invalid.packed()));
        assert!(!state.select(17, &[]));
        assert_eq!(state.read(1), Some(0.4));
        assert_eq!(state.live.activity(), 1 << (PITCHES + 1));
    }
}

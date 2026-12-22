//! Given the aperture and pitch boundaries, a band with n eligible zeros has
//! n + 1 legal choices, including idle. Pack their Cartesian product into a
//! single little-endian integer, followed immediately by one bit per control.
use crate::state::PITCHES;

// At most 2^32 choices per pitch. A stack buffer suffices even if the
// combined index exceeds every native integer width.
const MAX_BYTES: usize = 4 * PITCHES;

#[derive(Clone, Debug)]
pub struct Layout {
    // In global one-based ranks, pitch i owns (edges[i], edges[i+1]].
    edges: [u32; PITCHES + 1],
    pitch_bits: usize,
}

impl Layout {
    /// Scan initialization has already validated the ordered ordinate bank.
    /// Find only the cuts through the eligible subrange, without rescanning it.
    pub fn new(ordinates: &[f64], ends: &[f64], offset: usize, count: usize) -> Option<Self> {
        let stop = offset.checked_add(count)?;
        let window = ordinates.get(offset..stop)?;
        let mut edges = [u32::try_from(stop).ok()?; PITCHES + 1];
        edges[0] = offset as u32;
        if !window.is_empty() {
            if ends.len() != PITCHES - 1 || !ends.is_sorted() || ends.iter().any(|x| !x.is_finite())
            {
                return None;
            }
            for (i, &end) in ends.iter().enumerate() {
                edges[i + 1] = (offset + window.partition_point(|&g| g <= end)) as u32;
            }
        }
        let mut layout = Self {
            edges,
            pitch_bits: 0,
        };
        // The maximum code is exactly product(n_i + 1) - 1. Counting its
        // bits works even for a power of two or the sole all-idle choice.
        let maxima = std::array::from_fn(|i| {
            if edges[i] == edges[i + 1] {
                0
            } else {
                edges[i + 1]
            }
        });
        let max = layout.index(&maxima)?;
        if let Some(i) = max.iter().rposition(|&byte| byte != 0) {
            layout.pitch_bits = 8 * (i + 1) - max[i].leading_zeros() as usize;
        }
        Some(layout)
    }

    pub fn bits(&self, users: usize) -> usize {
        self.pitch_bits + users
    }

    fn index(&self, ranks: &[u32; PITCHES]) -> Option<[u8; MAX_BYTES]> {
        let mut code = [0u8; MAX_BYTES];
        // Horner's rule gives pitch zero the least significant digit.
        for (&rank, bounds) in ranks.iter().zip(self.edges.windows(2)).rev() {
            let (lo, hi) = (bounds[0], bounds[1]);
            if rank != 0 && (rank <= lo || rank > hi) {
                return None;
            }
            if hi == lo {
                continue;
            }
            let radix = u64::from(hi - lo) + 1;
            let mut carry = if rank == 0 { 0 } else { u64::from(rank - lo) };
            for byte in &mut code {
                carry += u64::from(*byte) * radix;
                *byte = carry as u8;
                carry >>= 8;
            }
            debug_assert_eq!(carry, 0);
        }
        Some(code)
    }

    pub fn encode(&self, ranks: &[u32; PITCHES], flags: &[bool]) -> Option<Vec<u8>> {
        let code = self.index(ranks)?;
        let len = self.pitch_bits.div_ceil(8);
        let mut packed = vec![0; self.bits(flags.len()).div_ceil(8)];
        packed[..len].copy_from_slice(&code[..len]);
        for (i, &active) in flags.iter().enumerate() {
            let bit = self.pitch_bits + i;
            packed[bit / 8] |= u8::from(active) << (bit % 8);
        }
        Some(packed)
    }

    pub fn decode(&self, bytes: &[u8], users: usize) -> Option<([u32; PITCHES], Vec<bool>)> {
        let bits = self.pitch_bits.checked_add(users)?;
        if bytes.len() != bits.div_ceil(8) || (bits % 8 != 0 && bytes.last()? >> (bits % 8) != 0) {
            return None;
        }
        let mut buffer = [0u8; MAX_BYTES];
        let code = &mut buffer[..self.pitch_bits.div_ceil(8)];
        code.copy_from_slice(&bytes[..code.len()]);
        if self.pitch_bits % 8 != 0 {
            *code.last_mut()? &= (1 << (self.pitch_bits % 8)) - 1;
        }
        let mut ranks = [0; PITCHES];
        for (rank, bounds) in ranks.iter_mut().zip(self.edges.windows(2)) {
            let (lo, hi) = (bounds[0], bounds[1]);
            if hi == lo {
                continue;
            }
            let radix = u64::from(hi - lo) + 1;
            let mut digit = 0u64;
            for byte in code.iter_mut().rev() {
                let value = digit * 256 + u64::from(*byte);
                *byte = (value / radix) as u8;
                digit = value % radix;
            }
            if digit != 0 {
                *rank = lo + digit as u32;
            }
        }
        // A nonzero quotient indicates an unused code above the last tuple.
        if code.iter().any(|&byte| byte != 0) {
            return None;
        }
        let flags = (self.pitch_bits..bits)
            .map(|bit| bytes[bit / 8] & (1 << (bit % 8)) != 0)
            .collect();
        Some((ranks, flags))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_small_code_resolves_uniquely_or_is_rejected() {
        // The window contains global ranks 2, 3 in pitch zero and 4 in pitch one.
        let z = [1., 2., 3., 4., 5.];
        let ends: [f64; PITCHES - 1] = std::array::from_fn(|i| 3. + i as f64);
        let layout = Layout::new(&z, &ends, 1, 3).unwrap();
        assert_eq!(layout.bits(5), 8);
        for byte in 0..=u8::MAX {
            let decoded = layout.decode(&[byte], 5);
            let code = byte & 7;
            if code >= 6 {
                assert!(decoded.is_none());
                continue;
            }
            let (ranks, flags) = decoded.unwrap();
            assert_eq!(ranks[0], [0, 2, 3][(code % 3) as usize]);
            assert_eq!(ranks[1], if code >= 3 { 4 } else { 0 });
            assert!(ranks[2..].iter().all(|&r| r == 0));
            assert_eq!(
                flags,
                (3..8).map(|i| byte & (1 << i) != 0).collect::<Vec<_>>()
            );
            assert_eq!(layout.encode(&ranks, &flags).unwrap(), [byte]);
        }
        for (band, rank) in [(0, 1), (0, 4), (1, 3), (1, 5), (2, 4)] {
            let mut bad = [0; PITCHES];
            bad[band] = rank;
            assert!(layout.encode(&bad, &[]).is_none());
        }
        assert!(layout.decode(&[0x80], 4).is_none());
        assert!(layout.decode(&[0, 0], 4).is_none());
        assert!(layout.decode(&[], 4).is_none());
        assert!(Layout::new(&z, &ends, 1, usize::MAX).is_none());
        assert!(Layout::new(&z, &ends, 1, 5).is_none());
        assert!(Layout::new(&z, &[], 0, 1).is_none());
    }

    #[test]
    fn no_ordinates_or_no_controls_need_no_placeholder_bits() {
        let layout = Layout::new(&[], &[], 0, 0).unwrap();
        for users in [0, 1, 4, 8, 9, 64, 4096] {
            let flags: Vec<bool> = (0..users).map(|i| i % 3 == 0).collect();
            let bytes = layout.encode(&[0; PITCHES], &flags).unwrap();
            assert_eq!(layout.bits(users), users);
            assert_eq!(bytes.len(), users.div_ceil(8));
            assert_eq!(layout.decode(&bytes, users).unwrap(), ([0; PITCHES], flags));
        }
    }

    #[test]
    fn exact_width_across_a_power_of_two_beyond_native_integers() {
        let z: Vec<_> = (1..=255 * PITCHES + 1).map(|n| n as f64).collect();
        let ends: [f64; PITCHES - 1] = std::array::from_fn(|i| (255 * (i + 1)) as f64);
        // 21 digits in base 256. Adding a single eligible rank takes one extra bit.
        for extra in [0, 1] {
            let count = 255 * PITCHES + extra;
            let layout = Layout::new(&z, &ends, 0, count).unwrap();
            assert_eq!(layout.bits(0), 8 * PITCHES + extra);
            let mut ranks = std::array::from_fn(|i| (255 * (i + 1)) as u32);
            ranks[PITCHES - 1] = count as u32;
            let bytes = layout.encode(&ranks, &[]).unwrap();
            assert_eq!(layout.decode(&bytes, 0).unwrap(), (ranks, vec![]));
            if extra == 0 {
                assert_eq!(bytes, [0xff; PITCHES]);
            }
        }
    }
}

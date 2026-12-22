//! Streaming little-endian u24 differences in units of 2⁻¹⁹.
//! Parts may interleave. Bytes within each part must arrive in order.

const MAX_PARTS: usize = 6;
use crate::state::MAX_ZEROS as MAX_ORDINATES;
const UNIT: f64 = 1.0 / 524_288.0;

#[derive(Clone, Copy, Default)]
struct Part {
    bytes: usize,
    word: u32,
    sum: u64,
}

pub struct Decoder {
    parts: [Part; MAX_PARTS],
    count: usize,
    part_size: usize,
    ordinates: Vec<f64>,
    failed: bool,
}

impl Decoder {
    /// `part_size` counts ordinates, not bytes.
    pub fn new(parts: usize, part_size: usize) -> Option<Self> {
        let total = parts.checked_mul(part_size)?;
        if parts > MAX_PARTS || total == 0 || total > MAX_ORDINATES {
            return None;
        }
        let mut ordinates = Vec::new();
        ordinates.try_reserve_exact(total).ok()?;
        ordinates.resize(total, 0.0);
        Some(Self {
            parts: [Part::default(); MAX_PARTS],
            count: parts,
            part_size,
            ordinates,
            failed: false,
        })
    }

    /// Append to a zero-based part. Any error permanently invalidates this load.
    pub fn push(&mut self, part: usize, chunk: &[u8]) -> bool {
        if self.failed || part >= self.count {
            self.failed = true;
            return false;
        }
        let state = &mut self.parts[part];
        if chunk.len() > 3 * self.part_size - state.bytes {
            self.failed = true;
            return false;
        }
        let mut position = part * self.part_size + state.bytes / 3;
        let mut shift = 8 * (state.bytes % 3);
        for &byte in chunk {
            state.word |= u32::from(byte) << shift;
            shift += 8;
            if shift == 24 {
                if state.word == 0 {
                    self.failed = true;
                    return false;
                }
                state.sum += u64::from(state.word);
                self.ordinates[position] = state.sum as f64 * UNIT;
                position += 1;
                state.word = 0;
                shift = 0;
            }
        }
        state.bytes += chunk.len();
        true
    }

    /// Join the part-local sums in rank order, reusing the output allocation.
    pub fn finish(mut self) -> Option<Vec<f64>> {
        if self.failed
            || self.parts[..self.count]
                .iter()
                .any(|p| p.bytes != 3 * self.part_size)
        {
            return None;
        }
        // The largest possible integer sum is below 2^47. Scaling by a
        // power of two and adding each preceding endpoint are both exact.
        let mut previous = 0.0;
        for part in self.ordinates.chunks_exact_mut(self.part_size) {
            let base = previous;
            for ordinate in part {
                *ordinate += base;
                if *ordinate <= previous {
                    return None;
                }
                previous = *ordinate;
            }
        }
        Some(self.ordinates)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interleaved_parts_keep_independent_partial_words() {
        let mut decoder = Decoder::new(3, 2).unwrap();
        assert!(decoder.push(2, &[0xff, 0xff]));
        assert!(decoder.push(1, &[2, 0, 0, 3]));
        assert!(decoder.push(2, &[0xff, 1, 0, 0]));
        assert!(decoder.push(0, &[1]));
        assert!(decoder.push(1, &[0, 0]));
        assert!(decoder.push(0, &[]));
        assert!(decoder.push(0, &[2, 3, 0, 0, 8]));
        let first = 0x030201;
        let second = first + 0x080000;
        let fourth = second + 5;
        let sums = [
            first,
            second,
            second + 2,
            fourth,
            fourth + 0xffffff,
            fourth + 0x1000000,
        ];
        assert_eq!(decoder.finish().unwrap(), sums.map(|s| f64::from(s) * UNIT));
    }

    #[test]
    fn every_chunk_boundary_preserves_the_sum() {
        let data = [0, 0, 8, 0, 0, 4, 0, 0, 2];
        for width in 1..=data.len() {
            let mut decoder = Decoder::new(1, 3).unwrap();
            for chunk in data.chunks(width) {
                assert!(decoder.push(0, chunk));
            }
            assert_eq!(decoder.finish().unwrap(), [1.0, 1.5, 1.75]);
        }
    }

    #[test]
    fn rejects_empty_oversized_and_overflowing_dimensions() {
        for (count, size) in [(0, 1), (1, 0), (7, 1), (6, 1_000_001), (2, usize::MAX)] {
            assert!(Decoder::new(count, size).is_none());
        }
    }

    #[test]
    fn every_part_must_be_complete() {
        for size in 0..3 {
            let mut decoder = Decoder::new(2, 1).unwrap();
            assert!(decoder.push(1, &[1, 0, 0]));
            assert!(decoder.push(0, &[2, 0, 0][..size]));
            assert!(decoder.finish().is_none());
        }
    }

    #[test]
    fn invalid_data_cannot_be_retried_or_ignored() {
        let mut decoder = Decoder::new(1, 2).unwrap();
        assert!(decoder.push(0, &[1, 0, 0, 0, 0]));
        assert!(!decoder.push(0, &[0]));
        assert!(!decoder.push(0, &[1]));
        assert!(decoder.finish().is_none());

        for part in [0, 1, usize::MAX] {
            let mut decoder = Decoder::new(1, 1).unwrap();
            assert!(decoder.push(0, &[1, 0, 0]));
            assert!(!decoder.push(part, &[2]));
            assert!(decoder.finish().is_none());
        }
    }
}

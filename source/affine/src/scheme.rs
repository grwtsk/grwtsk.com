//! Finite windows in the closed-point subspace of Spec(Z).
//! Arithmetic incidence is downstream of the spectral detector.
pub const MAX_CELLS: usize = 830_001;
pub const TIERS: u8 = 70;
const DAY_TICKS: u32 = 480_000;

#[derive(Default)]
pub struct Score {
    pub samples: Vec<i16>,
    pub cuts: Vec<u8>,
    /// [successful tier, first crossing distance] from the selected signal
    /// for each anchor. An absent crossing is encoded as [0, 0].
    pub apertures: Vec<u8>,
    pub points: Vec<u32>,
}

impl Score {
    pub fn new(len: usize) -> Option<Self> {
        if !(2..=MAX_CELLS).contains(&len) {
            return None;
        }
        Some(Self {
            samples: vec![0; len],
            cuts: vec![0; len],
            apertures: vec![0; 2 * len],
            points: Vec::new(),
        })
    }

    pub fn passes(&self, cell: usize) -> bool {
        cell >= 2 && self.samples.get(cell).is_some_and(|&s| s > 16_000)
    }

    pub fn build(&mut self) -> bool {
        self.points.clear();
        if self.cuts.len() != self.samples.len()
            || self.cuts.iter().any(|&t| t >= TIERS)
            || !self.validate_apertures()
        {
            return false;
        }
        let mut ticks = 0;
        for i in 2..self.samples.len() {
            if !self.passes(i) {
                continue;
            }
            let x = i as u32;
            if let Some(&previous) = self.points.last() {
                let gap = x - previous;
                ticks += if gap == 1 { 1 } else { 1 + gap / 2 };
            }
            self.points.push(x);
            if ticks >= DAY_TICKS {
                break;
            }
        }
        true
    }

    // A short, synthetic score can exercise the signed detector alone.
    // The published bank must supply crossings, including composite anchors.
    fn detector_only(&self) -> bool {
        self.samples.len() < MAX_CELLS && self.apertures.iter().all(|&byte| byte == 0)
    }

    fn validate_apertures(&self) -> bool {
        let len = self.samples.len();
        if len < 2 || self.apertures.len() != 2 * len || self.apertures[..4] != [0; 4] {
            return false;
        }
        if self.detector_only() {
            return true;
        }
        // Maintain the full-signal first crossing and minimum stable tier
        // over (anchor, crossing]. This checks the entire bank in one pass,
        // including anchors beyond the end of the scheduled day.
        let mut crossing = None;
        let mut stable = TIERS - 1;
        for x in (2..len).rev() {
            let tier = self.apertures[2 * x];
            let gap = self.apertures[2 * x + 1] as usize;
            if let Some(y) = crossing {
                // Stable + 1 is the first disagreement in this interval.
                if x + gap != y || tier >= TIERS || tier < stable || tier == stable + 1 {
                    return false;
                }
            } else if tier != 0 || gap != 0 {
                return false;
            }
            if self.passes(x) {
                crossing = Some(x);
                stable = self.cuts[x];
            } else {
                stable = stable.min(self.cuts[x]);
            }
        }
        true
    }

    /// The first crossing measured at the narrowest successful checkpoint.
    /// Its distance was computed independently of the full signal's target.
    pub fn selection(&self, x: usize) -> Option<(usize, u8)> {
        if !(2..self.samples.len()).contains(&x) {
            return None;
        }
        if self.detector_only() {
            return self.next(x);
        }
        let tier = *self.apertures.get(2 * x)?;
        let gap = *self.apertures.get(2 * x + 1)? as usize;
        (gap != 0 && tier < TIERS && x + gap < self.samples.len()).then_some((x + gap, tier))
    }

    /// Full-signal crossing and narrowest checkpoint that agrees there
    /// and at every wider aperture on the complete intervening interval.
    pub fn next(&self, x: usize) -> Option<(usize, u8)> {
        let mut tier = TIERS - 1;
        for i in x.checked_add(1)?..self.samples.len() {
            tier = tier.min(self.cuts[i]);
            if self.passes(i) {
                return Some((i, tier));
            }
        }
        None
    }
}

/// Input labels have already been selected. Keep their order, and treat
/// negative generators identically to their positive associates.
pub fn project(generator: f64, labels: &mut [f64], open: bool) -> Option<usize> {
    fn integer(x: f64) -> bool {
        x.abs() <= 9_007_199_254_740_991.0 && x.fract() == 0.0
    }
    if !integer(generator) || labels.iter().any(|&p| !integer(p) || p < 2.0) {
        return None;
    }
    let n = generator.abs() as u64;
    let mut used = 0;
    for i in 0..labels.len() {
        let p = labels[i] as u64;
        if (n % p != 0) == open {
            labels[used] = labels[i];
            used += 1;
        }
    }
    Some(used)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn affine_window_and_complement() {
        for (n, open, want) in [
            (0., false, vec![2., 3., 5., 7.]),
            (0., true, vec![]),
            (-12., false, vec![2., 3.]),
            (12., true, vec![5., 7.]),
            (1., false, vec![]),
            (1., true, vec![2., 3., 5., 7.]),
        ] {
            let mut labels = [2., 3., 5., 7.];
            let len = project(n, &mut labels, open).unwrap();
            assert_eq!(&labels[..len], &want);
        }
        assert!(project(1.5, &mut [2.], false).is_none());
        assert!(project(2., &mut [0.], true).is_none());
    }

    #[test]
    fn decisions_come_only_from_samples_and_cutoffs_include_the_whole_gap() {
        let mut score = Score::new(8).unwrap();
        score.samples[2..].copy_from_slice(&[16001, 16000, 0, 16001, 16002, 0]);
        score.cuts[2..].copy_from_slice(&[6, 7, 2, 9, 3, 2]);
        assert!(score.build());
        assert_eq!(score.points, vec![2, 5, 6]);
        assert_eq!(score.next(2), Some((5, 2)));
        assert_eq!(score.selection(2), score.next(2));
        assert_eq!(score.next(6), None);
        score.cuts[3] = 70;
        assert!(!score.build());
    }

    #[test]
    fn selected_crossing_is_separate_from_stable_cutoff_and_checked_at_every_anchor() {
        let mut score = Score::new(8).unwrap();
        score.samples[2] = 16001;
        score.samples[5] = 16001;
        score.cuts[3..=5].copy_from_slice(&[5, 9, 12]);
        score.apertures[4..10].copy_from_slice(&[8, 3, 11, 2, 12, 1]);
        assert!(score.build());
        assert_eq!(score.next(2), Some((5, 5)));
        assert_eq!(score.selection(2), Some((5, 8)));
        assert_eq!(score.selection(3), Some((5, 11)));
        assert_eq!(score.selection(5), None);
        assert_eq!(score.selection(usize::MAX), None);
        for (byte, invalid) in [(0, 4), (4, 4), (4, 6), (4, 70), (7, 1), (8, 0), (11, 1)] {
            let saved = score.apertures[byte];
            score.apertures[byte] = invalid;
            assert!(!score.build());
            assert!(score.points.is_empty());
            score.apertures[byte] = saved;
        }
    }
}

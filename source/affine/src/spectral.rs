//! Incremental spectral score and chord. The caller owns the ordinates so
//! restarting a scan never copies the six-million-element bank.

use std::f64::consts::PI;

const BLOCK: usize = 8192;
const GRID: usize = 65536;
const PREVIEW: usize = 4096;

// Both coordinates have a zero first control point. Bisect the height of
// the default Bézier curve exactly as in the interactive widthAt function.
fn cubic(t: f64, b: f64, c: f64, d: f64) -> f64 {
    let v = 1.0 - t;
    3.0 * t * v * (v * b + t * c) + t * t * t * d
}

fn width(fraction: f64) -> f64 {
    if fraction <= 0.0 || fraction >= 1.0 {
        return 0.0;
    }
    let (mut a, mut b) = (0.0, 1.0);
    for _ in 0..40 {
        let t = (a + b) * 0.5;
        if cubic(t, 0.065, 0.555, 1.0) < fraction {
            a = t;
        } else {
            b = t;
        }
    }
    cubic((a + b) * 0.5, 1.19, 0.845, 0.0).clamp(0.0, 1.0)
}

pub struct Scan {
    lut: Vec<f64>,
    ends: Vec<f64>,
    length: usize,
    first: f64,
    height: f64,
    area: f64,
    index: usize,
    count: usize,
    high: f64,
    log_x: f64,
    root_x: f64,
    sum: f64,
    bin: usize,
    energy: Vec<f64>,
    powers: Vec<f64>,
    ranks: Vec<u32>,
    peak: f64,
    lead: usize,
}

impl Scan {
    pub fn new(ordinates: &[f64], notes: &[f64], height: f64, area: f64) -> Option<Self> {
        let first = *ordinates.first()?;
        let last = *ordinates.last()?;
        if !(first > 0.0 && last <= height && height.is_finite() && area.is_finite() && area > 0.0)
            || !ordinates.is_sorted_by(|a, b| a < b)
            || notes.is_empty()
            || !notes.iter().all(|v| v.is_finite())
            || !notes.is_sorted_by(|a, b| a < b)
        {
            return None;
        }
        // These are the boundaries between adjacent notes. The last bin
        // takes the remainder, even at the upper endpoint of the spectrum.
        let ratio = last / first;
        let ends: Vec<_> = notes
            .windows(2)
            .map(|pair| first * ratio.powf(((pair[0] + pair[1]) * 0.5) / 48.0))
            .collect();
        if !ends.iter().all(|v| v.is_finite()) {
            return None;
        }
        // Include the right endpoint and a zero beyond it for interpolation.
        let lut = (0..=GRID + 1)
            .map(|i| width(i as f64 / GRID as f64))
            .collect();
        Some(Self {
            lut,
            ends,
            length: ordinates.len(),
            first,
            height,
            area,
            index: ordinates.len(),
            count: 0,
            high: height,
            log_x: 0.0,
            root_x: 0.0,
            sum: 0.0,
            bin: 0,
            energy: vec![0.0; notes.len()],
            powers: vec![-1.0; notes.len()],
            ranks: vec![0; notes.len()],
            peak: -1.0,
            lead: 0,
        })
    }

    /// Replace any pending request without rebuilding the table or pitch bins.
    pub fn start(&mut self, x: u32, count: usize, high: f64) -> bool {
        if x < 2
            || count == 0
            || count > self.length
            || count > u32::MAX as usize
            || !(self.first <= high && high <= self.height)
        {
            return false;
        }
        self.log_x = f64::from(x).ln();
        self.root_x = f64::from(x).sqrt();
        self.index = 0;
        self.count = count;
        self.high = high;
        self.sum = 0.0;
        self.bin = 0;
        self.energy.fill(0.0);
        self.powers.fill(-1.0);
        self.ranks.fill(0);
        self.peak = -1.0;
        self.lead = 0;
        true
    }

    fn weight(&self, t: f64) -> f64 {
        let j = t as usize;
        if j > GRID {
            return 0.0;
        }
        self.lut[j] + (self.lut[j + 1] - self.lut[j]) * (t - j as f64)
    }

    fn chord_sample(&mut self, index: usize, g: f64, cosine: f64, scale: f64) {
        while self.bin < self.ends.len() && g > self.ends[self.bin] {
            self.bin += 1;
        }
        let w = self.weight(g * scale);
        let power = w * w * (0.55 - 0.45 * cosine);
        self.energy[self.bin] += power;
        if power > self.powers[self.bin] {
            self.powers[self.bin] = power;
            self.ranks[self.bin] = (index + 1) as u32;
            if power > self.peak {
                self.peak = power;
                self.lead = self.bin;
            }
        }
    }

    /// Sample the midpoint of each equal stratum of the selected prefix.
    /// A preview supplies only a chord, never a spectral score.
    pub fn preview(&mut self, ordinates: &[f64], x: u32, count: usize, high: f64) -> bool {
        if ordinates.len() != self.length || !self.start(x, count, high) {
            return false;
        }
        self.index = self.length;
        self.sum = f64::NAN;
        if ordinates[count - 1] > high {
            return false;
        }
        let size = count.min(PREVIEW);
        let scale = GRID as f64 / high;
        for i in 0..size {
            // Widen before multiplying so this also works on wasm32.
            let index = ((2 * i + 1) as u64 * count as u64 / (2 * size) as u64) as usize;
            let g = ordinates[index];
            self.chord_sample(index, g, (g * self.log_x).cos(), scale);
        }
        true
    }

    /// Supply the same immutable bank on each step. Only the chord uses the
    /// selected aperture. The score always integrates the entire spectrum.
    pub fn step(&mut self, ordinates: &[f64]) -> bool {
        if self.index == self.length {
            return true;
        }
        if ordinates.len() != self.length || ordinates[self.count - 1] > self.high {
            // Never report a truncated bank as a valid measurement.
            self.sum = f64::NAN;
            self.index = self.length;
            return true;
        }
        let stop = self.length.min(self.index + BLOCK);
        let full = GRID as f64 / self.height;
        let selected = GRID as f64 / self.high;
        for &g in &ordinates[self.index..stop] {
            let cosine = (g * self.log_x).cos();
            self.sum -= self.weight(g * full) * cosine;
            if self.index < self.count {
                self.chord_sample(self.index, g, cosine, selected);
            }
            self.index += 1;
        }
        self.index == self.length
    }

    pub fn score(&self) -> f64 {
        self.sum * 2.0 * PI * self.root_x / (self.height * self.area * self.log_x)
    }

    pub fn energy(&self) -> &[f64] {
        &self.energy
    }

    /// One-based position in the original bank of the strongest contributor
    /// to each bin. A zero indicates the bin received no samples.
    pub fn ranks(&self) -> &[u32] {
        &self.ranks
    }

    pub fn lead(&self) -> usize {
        self.lead
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOTES: &[f64] = &[0.0, 12.0, 24.0, 36.0, 48.0];
    const AREA: f64 = 0.15 * (1.19 * 1.555 + 0.845 * 1.935);

    // Reference values from the original JavaScript worker. libm and V8
    // can differ in the last bits of a trigonometric function.
    fn close(actual: f64, expected: f64) {
        assert!(
            (actual - expected).abs() < 1e-12 * expected.abs().max(1.0),
            "got {actual}, expected {expected}"
        );
    }

    #[test]
    fn aperture_changes_energy_but_not_the_full_score() {
        let z = [
            14.125, 21.02, 25.01, 30.42, 32.935, 37.586, 40.918, 43.327, 48.005, 49.77, 53.0,
        ];
        let mut scan = Scan::new(&z, NOTES, 54.0, AREA).unwrap();
        assert_eq!(scan.lut.len(), 65538);
        close(scan.weight(32768.0), 0.6891355867899228);
        assert_eq!(scan.weight(65536.0), 0.0);
        assert_eq!(scan.weight(65537.0), 0.0);
        assert!(scan.start(7, 8, 46.2));
        assert!(scan.step(&z));
        let score = scan.score();
        close(score, 0.7546395730492208);
        assert_eq!(scan.lead(), 1);
        assert_eq!(scan.ranks(), [1, 2, 4, 5, 0]);
        let expected = [
            0.5120840345081131,
            0.5187373257237173,
            0.5086542253535298,
            0.2178778409314583,
            0.0,
        ];
        assert_eq!(scan.energy().len(), expected.len());
        for (&actual, expected) in scan.energy().iter().zip(expected) {
            close(actual, expected);
        }
        let chord = scan.energy().to_vec();
        assert!(scan.preview(&z, 7, 8, 46.2));
        assert_eq!(scan.energy(), chord);
        assert_eq!(scan.ranks(), [1, 2, 4, 5, 0]);
        assert!(scan.start(7, z.len(), 54.0));
        assert!(scan.step(&z));
        assert_eq!(scan.score(), score);
        assert!(scan.energy()[4] > 0.0);
    }

    #[test]
    fn crossing_a_block_and_restarting_preserves_sample_order() {
        let z: Vec<_> = (1..=8195).map(f64::from).collect();
        let mut scan = Scan::new(&z, NOTES, 8195.0, AREA).unwrap();
        assert!(scan.start(17, 8194, 8194.5));
        assert!(!scan.step(&z));
        assert_eq!(scan.index, 8192);
        assert!(scan.step(&z));
        assert!(scan.step(&z));
        close(scan.score(), 0.0000011902218375719465);
        assert_eq!(scan.lead(), 3);
        close(scan.energy()[4], 867.7211056446318);
        assert_eq!(scan.ranks(), [3, 28, 276, 2547, 2669]);

        assert!(scan.start(17, 8194, 8194.5));
        assert!(!scan.step(&z));
        assert!(scan.start(19, 1, 2.0));
        assert!(!scan.step(&z));
        assert!(scan.step(&z));
        close(scan.score(), 0.0000011449402546633017);
        close(scan.energy()[0], 0.4707679133159864);
        assert_eq!(scan.energy()[1..], [0.0; 4]);
        assert_eq!(scan.ranks(), [1, 0, 0, 0, 0]);
        assert_eq!(scan.lead(), 0);
    }

    #[test]
    fn preview_keeps_source_ranks_instead_of_sample_numbers() {
        let z: Vec<_> = (1..=8195).map(f64::from).collect();
        let mut scan = Scan::new(&z, NOTES, 8195.0, AREA).unwrap();
        assert!(scan.preview(&z, 17, 8194, 8194.5));
        assert!(scan.score().is_nan());
        assert_eq!(scan.ranks(), [2, 28, 276, 2496, 2720]);
        assert_eq!(scan.lead(), 3);
        close(scan.energy()[3], 292.8473165609379);
        close(scan.energy()[4], 433.5139587751586);
        assert!(scan.preview(&z, 19, 1, 2.0));
        assert_eq!(scan.ranks(), [1, 0, 0, 0, 0]);
    }

    #[test]
    fn reject_invalid_inputs_and_never_index_a_short_bank() {
        let z = [1.0, 2.0];
        assert!(Scan::new(&[], NOTES, 2.0, AREA).is_none());
        assert!(Scan::new(&z, &[], 2.0, AREA).is_none());
        assert!(Scan::new(&z, &[1.0, f64::NAN], 2.0, AREA).is_none());
        assert!(Scan::new(&[1.0, 1.0], NOTES, 2.0, AREA).is_none());
        assert!(Scan::new(&z, NOTES, 1.5, AREA).is_none());
        assert!(Scan::new(&z, NOTES, 2.0, 0.0).is_none());
        let mut scan = Scan::new(&z, NOTES, 2.0, AREA).unwrap();
        assert!(!scan.start(1, 1, 1.5));
        assert!(!scan.start(2, 0, 1.5));
        assert!(!scan.start(2, 3, 2.0));
        assert!(!scan.start(2, 1, f64::NAN));
        assert!(!scan.start(2, 1, 3.0));
        assert!(!scan.preview(&z[..1], 2, 2, 2.0));
        assert!(!scan.preview(&z, 2, 2, 1.5));
        assert!(scan.start(2, 2, 2.0));
        assert!(scan.step(&z[..1]));
        assert!(scan.score().is_nan());
    }
}

//! Incremental spectral score and chord. The caller owns the ordinates so
//! restarting a scan never copies the six-million-element bank.

use std::f64::consts::PI;

const BLOCK: usize = 8192;
const GRID: usize = 65536;
const PREVIEW: usize = 640;
const HANDLES: [f64; 4] = [1.19, 0.065, 0.845, 0.555];

/// A dyadic grid for the absolute ordinate. Keep the source bank unchanged,
/// even when two ranks round to the same frequency.
#[derive(Clone, Copy)]
pub struct Grid {
    scale: f64,
    unit: f64,
}

impl Grid {
    pub fn new(bits: u32) -> Option<Self> {
        if !(6..=19).contains(&bits) {
            return None;
        }
        let scale = f64::from(1_u32 << bits);
        Some(Self {
            scale,
            unit: scale.recip(),
        })
    }

    fn ordinate(self, g: f64) -> f64 {
        (g * self.scale).round() * self.unit
    }
}

// Both coordinates have a zero first control point. Bisect the height of
// the Bézier curve exactly as in the interactive widthAt function.
fn cubic(t: f64, b: f64, c: f64, d: f64) -> f64 {
    let v = 1.0 - t;
    3.0 * t * v * (v * b + t * c) + t * t * t * d
}

fn width(fraction: f64, [r1, h1, r2, h2]: [f64; 4]) -> f64 {
    if fraction <= 0.0 || fraction >= 1.0 {
        return 0.0;
    }
    let (mut a, mut b) = (0.0, 1.0);
    for _ in 0..40 {
        let t = (a + b) * 0.5;
        if cubic(t, h1, h2, 1.0) < fraction {
            a = t;
        } else {
            b = t;
        }
    }
    cubic((a + b) * 0.5, r1, r2, 0.0).clamp(0.0, 1.0)
}

pub struct Scan {
    lut: Vec<f64>,
    ends: Vec<f64>,
    // Exclusive rank offsets of nonempty pitch bins in the full bank.
    cuts: Vec<usize>,
    length: usize,
    first: f64,
    height: f64,
    area: f64,
    index: usize,
    offset: usize,
    count: usize,
    high: f64,
    log_x: f64,
    root_x: f64,
    sum: f64,
    aperture_sum: f64,
    bin: usize,
    energy: Vec<f64>,
    powers: Vec<f64>,
    ranks: Vec<u32>,
    samples: Vec<f64>,
    peak: f64,
    lead: usize,
}

impl Scan {
    pub fn new(ordinates: &[f64], notes: &[f64], height: f64, area: f64) -> Option<Self> {
        let first = *ordinates.first()?;
        let last = *ordinates.last()?;
        if !(first > 0.0 && last <= height && height.is_finite() && area.is_finite() && area > 0.0)
            || ordinates.len() > u32::MAX as usize
            || !ordinates.is_sorted_by(|a, b| a < b)
            || notes.is_empty()
            || notes.len() > PREVIEW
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
        let mut cuts = ends
            .iter()
            .map(|&upper| ordinates.partition_point(|&g| g <= upper))
            .filter(|&end| end > 0)
            .collect::<Vec<_>>();
        cuts.push(ordinates.len());
        cuts.dedup();
        // Include the right endpoint and a zero beyond it for interpolation.
        let lut = (0..=GRID + 1)
            .map(|i| width(i as f64 / GRID as f64, HANDLES))
            .collect();
        Some(Self {
            lut,
            ends,
            cuts,
            length: ordinates.len(),
            first,
            height,
            area,
            index: ordinates.len(),
            offset: 0,
            count: 0,
            high: height,
            log_x: 0.0,
            root_x: 0.0,
            sum: 0.0,
            aperture_sum: 0.0,
            bin: 0,
            energy: vec![0.0; notes.len()],
            powers: vec![-1.0; notes.len()],
            ranks: vec![0; notes.len()],
            samples: Vec::with_capacity(4 * PREVIEW),
            peak: -1.0,
            lead: 0,
        })
    }

    fn reset(&mut self, x: f64, offset: usize, count: usize, high: f64) {
        self.log_x = x.ln();
        self.root_x = x.sqrt();
        self.offset = offset;
        self.count = count;
        self.high = high;
        self.samples.clear();
        self.bin = 0;
        self.energy.fill(0.0);
        self.powers.fill(-1.0);
        self.ranks.fill(0);
        self.peak = -1.0;
        self.lead = 0;
    }

    /// Replace any pending request without rebuilding the table or pitch bins.
    pub fn start(&mut self, x: u32, count: usize, high: f64) -> bool {
        if x < 2 || count == 0 || count > self.length || !(self.first < high && high <= self.height)
        {
            return false;
        }
        self.reset(f64::from(x), 0, count, high);
        self.index = 0;
        self.sum = 0.0;
        self.aperture_sum = 0.0;
        true
    }

    fn weight(&self, t: f64) -> f64 {
        let j = t as usize;
        if j > GRID {
            return 0.0;
        }
        self.lut[j] + (self.lut[j + 1] - self.lut[j]) * (t - j as f64)
    }

    fn chord_sample(&mut self, index: usize, g: f64, cosine: f64, w: f64) {
        while self.bin < self.ends.len() && g > self.ends[self.bin] {
            self.bin += 1;
        }
        if w == 0.0 {
            return;
        }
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

    /// A preview must refer to the exact open prefix of the specified height.
    pub fn preview(&mut self, ordinates: &[f64], x: u32, count: usize, high: f64) -> bool {
        self.preview_at(ordinates, x, count, high, None)
    }

    pub fn preview_at(
        &mut self,
        ordinates: &[f64],
        x: u32,
        count: usize,
        high: f64,
        grid: Option<Grid>,
    ) -> bool {
        let [r1, h1, r2, h2] = HANDLES;
        count > 0
            && count == ordinates.partition_point(|&g| g < high)
            && self.sample_at(ordinates, f64::from(x), [0.0, high, r1, h1, r2, h2], grid)
    }

    /// One weighted set for the visible knots, chord and selected source ranks.
    /// Strict endpoints have zero weight. A small window is enumerated once,
    /// and a larger window contributes one rank from each disjoint stratum.
    pub fn sample(&mut self, ordinates: &[f64], x: f64, shape: [f64; 6]) -> bool {
        self.sample_at(ordinates, x, shape, None)
    }

    pub fn sample_at(
        &mut self,
        ordinates: &[f64],
        x: f64,
        shape: [f64; 6],
        grid: Option<Grid>,
    ) -> bool {
        let [low, high, r1, h1, r2, h2] = shape;
        if ordinates.len() != self.length
            || !x.is_finite()
            || x < 2.0
            || !(0.0 <= low && low <= high && high <= self.height)
            || !(0.0 <= h1 && h1 <= h2 && h2 <= 1.0)
            || !(0.0..=1.32).contains(&r1)
            || !(0.0..=1.32).contains(&r2)
        {
            return false;
        }
        let offset = ordinates.partition_point(|&g| g <= low);
        let count = if r1 == 0.0 && r2 == 0.0 {
            0
        } else {
            ordinates[offset..].partition_point(|&g| g < high)
        };
        self.reset(x, offset, count, high);
        self.index = self.length;
        // A sampled chord cannot certify a detector decision.
        self.sum = f64::NAN;
        self.aperture_sum = f64::NAN;
        if count == 0 {
            return true;
        }
        // Reserve one sample per occupied pitch bin. Distribute the rest by
        // cumulative proportions of the remaining ranks, so the quotas sum
        // to min(count, PREVIEW) and cannot exceed their bin populations.
        let stop = offset + count;
        let first = self.cuts.partition_point(|&end| end <= offset);
        let last = self.cuts.partition_point(|&end| end < stop);
        let bins = last - first + 1;
        let extra = count.min(PREVIEW) - bins;
        let remaining = count - bins;
        let mut apportioned = 0;
        let mut start = offset;
        let handles = [r1, h1, r2, h2];
        let scale = GRID as f64 / high;
        for bin in first..=last {
            let end = self.cuts[bin].min(stop);
            let population = end - start;
            let available = end - offset - (bin - first + 1);
            // Widen products before dividing to avoid wrap on wasm32.
            let through = (available as u64 * extra as u64 / remaining.max(1) as u64) as usize;
            let size = 1 + through - apportioned;
            for i in 0..size {
                let index =
                    start + ((2 * i + 1) as u64 * population as u64 / (2 * size) as u64) as usize;
                // Pitch and rank describe the original occurrence. Only the
                // phase, window weight and emitted frequency use the grid.
                let source = ordinates[index];
                let g = grid.map_or(source, |q| q.ordinate(source));
                let w = if g <= low || g >= high {
                    0.0
                } else if low == 0.0 && handles == HANDLES {
                    self.weight(g * scale)
                } else {
                    width((g - low) / (high - low), handles)
                };
                self.chord_sample(index, source, (g * self.log_x).cos(), w);
                self.samples
                    .extend_from_slice(&[(index + 1) as f64, g, w, self.bin as f64]);
            }
            start = end;
            apportioned = through;
        }
        true
    }

    /// Supply the same immutable bank on each step. Compute both the full
    /// reference signal and the selected detector's independently weighted sum.
    pub fn step(&mut self, ordinates: &[f64]) -> bool {
        if self.index == self.length {
            return true;
        }
        if ordinates.len() != self.length
            || ordinates[self.count - 1] >= self.high
            || ordinates.get(self.count).is_some_and(|&g| g < self.high)
        {
            // Never report a truncated bank as a valid measurement.
            self.sum = f64::NAN;
            self.aperture_sum = f64::NAN;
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
                let w = self.weight(g * selected);
                self.aperture_sum -= w * cosine;
                self.chord_sample(self.index, g, cosine, w);
            }
            self.index += 1;
        }
        self.index == self.length
    }

    pub fn score(&self) -> f64 {
        self.normalized(self.sum, self.height)
    }

    pub fn aperture_score(&self) -> f64 {
        self.normalized(self.aperture_sum, self.high)
    }

    fn normalized(&self, sum: f64, high: f64) -> f64 {
        if self.index != self.length {
            return f64::NAN;
        }
        sum * 2.0 * PI * self.root_x / (high * self.area * self.log_x)
    }

    /// Packed f64 records [one-based global rank, ordinate, weight, pitch bin].
    pub fn samples(&self) -> &[f64] {
        &self.samples
    }

    pub fn offset(&self) -> usize {
        self.offset
    }

    pub fn count(&self) -> usize {
        self.count
    }

    /// Inclusive upper bound for each pitch bin except the last.
    pub fn ends(&self) -> &[f64] {
        &self.ends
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

/// A first-crossing search fixes its aperture and precision for all steps.
/// It checks every intervening cell with the selected prefix, without
/// consulting the full signal, cutoff table or requested endpoint.
pub struct Crossing {
    cell: u32,
    last: u32,
    high: f64,
    count: usize,
    index: usize,
    sum: f64,
    grid: Option<Grid>,
}

impl Crossing {
    pub fn new(z: &[f64], anchor: u32, last: u32, high: f64, scan: &Scan) -> Option<Self> {
        if anchor < 2
            || anchor >= last
            || !(scan.first < high && high <= scan.height)
            || scan.length != z.len()
        {
            return None;
        }
        let count = z.partition_point(|&g| g < high);
        Some(Self {
            cell: anchor + 1,
            last,
            high,
            count,
            index: 0,
            sum: 0.,
            grid: None,
        })
    }

    pub fn on_grid(mut self, grid: Grid) -> Self {
        self.grid = Some(grid);
        self
    }

    /// None yields after at most one block. Some(0) indicates no crossing.
    pub fn step(&mut self, z: &[f64], scan: &Scan) -> Option<u32> {
        let scale = GRID as f64 / self.high;
        let mut remaining = BLOCK;
        while remaining > 0 && self.cell <= self.last {
            let x = self.cell as f64;
            let log = x.ln();
            let stop = self.count.min(self.index + remaining);
            for &source in &z[self.index..stop] {
                let g = self.grid.map_or(source, |q| q.ordinate(source));
                if g > 0.0 && g < self.high {
                    self.sum -= scan.weight(g * scale) * (g * log).cos();
                }
            }
            remaining -= stop - self.index;
            self.index = stop;
            if self.index < self.count {
                return None;
            }
            if self.sum * 2.0 * PI * x.sqrt() / (self.high * scan.area * log) > 2.0 / 3.0 {
                return Some(self.cell);
            }
            if self.cell == self.last {
                return Some(0);
            }
            self.cell += 1;
            self.index = 0;
            self.sum = 0.;
        }
        None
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
        close(scan.aperture_score(), 0.7081206278280129);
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
        assert_eq!(scan.aperture_score(), score);
        assert!(scan.energy()[4] > 0.0);
    }

    #[test]
    fn crossing_a_block_and_restarting_preserves_sample_order() {
        let z: Vec<_> = (1..=8195).map(f64::from).collect();
        let mut scan = Scan::new(&z, NOTES, 8195.0, AREA).unwrap();
        assert!(scan.start(17, 8194, 8194.5));
        assert!(!scan.step(&z));
        assert_eq!(scan.index, 8192);
        assert!(scan.aperture_score().is_nan());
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
        assert!(scan.aperture_score().is_nan());
        assert_eq!(scan.ranks(), [2, 25, 236, 2547, 2689]);
        assert_eq!(scan.lead(), 3);
        close(scan.energy()[3], 45.247545567952464);
        close(scan.energy()[4], 66.06267746119534);
        let samples = scan.samples().to_vec();
        assert_eq!(samples.len(), 4 * PREVIEW);
        let mut previous = 0.0;
        for raw in samples.chunks_exact(4) {
            assert!(previous < raw[0] && raw[0] <= 8194.0);
            assert_eq!(z[raw[0] as usize - 1], raw[1]);
            assert_eq!(
                raw[3] as usize,
                scan.ends().partition_point(|&g| g < raw[1])
            );
            previous = raw[0];
        }
        assert!(scan.sample(&z, 17.0, [0.0, 8194.5, 1.19, 0.065, 0.845, 0.555]));
        assert_eq!(scan.samples(), samples);
        assert!(scan.preview(&z, 19, 1, 2.0));
        assert_eq!(scan.ranks(), [1, 0, 0, 0, 0]);
    }

    #[test]
    fn sparse_bins_survive_sampling_and_clipping_at_both_ends() {
        // One rank each in the lowest two bins, empty interior bins, and
        // many thousands in the last. A global midpoint grid misses both.
        let mut z = vec![1., 10.];
        z.extend((90_000..=100_000).map(f64::from));
        let mut scan = Scan::new(&z, NOTES, 100_001., AREA).unwrap();
        for [low, high] in [
            [0., 100_001.],
            [1., 99_900.],
            [10., 90_641.],
            [10., 90_640.],
            [0., 11.],
        ] {
            assert!(scan.sample(&z, 17., [low, high, 1., 0.02, 0.5, 0.8]));
            let mut population = [0; NOTES.len()];
            for &g in z.iter().filter(|&&g| low < g && g < high) {
                population[scan.ends().partition_point(|&upper| g > upper)] += 1;
            }
            let mut observed = [0; NOTES.len()];
            let mut previous = 0.;
            for record in scan.samples().chunks_exact(4) {
                assert!(low < record[1] && record[1] < high);
                assert!(record[0] > previous);
                previous = record[0];
                observed[record[3] as usize] += 1;
            }
            let total: usize = population.iter().sum();
            assert_eq!(scan.count(), total);
            assert_eq!(observed.iter().sum::<usize>(), total.min(PREVIEW));
            for i in 0..NOTES.len() {
                assert_eq!(population[i] > 0, observed[i] > 0);
                assert_eq!(population[i] > 0, scan.ranks()[i] > 0);
                assert!(observed[i] <= population[i]);
            }
        }
    }

    #[test]
    fn two_ordinates_keep_their_multiplicity_and_signal_sign() {
        // First 14 ordinates at the precision of the website data.
        let z = [
            14.134725570678711,
            21.02203941345215,
            25.01085662841797,
            30.424875259399414,
            32.935062408447266,
            37.586177825927734,
            40.918718338012695,
            43.32707405090332,
            48.00515174865723,
            49.77383232116699,
            52.97032165527344,
            56.44624710083008,
            59.34704399108887,
            60.831777572631836,
        ];
        let mut scan = Scan::new(&z, NOTES, 62.0, AREA).unwrap();
        let h = 61.41227936669114;
        assert!(scan.preview(&z, 101, 14, h));
        assert_eq!(scan.samples().len(), 14 * 4);
        assert!(scan.start(101, 14, h));
        assert!(scan.step(&z));
        assert!((scan.aperture_score() - 0.860534).abs() < 1e-6);

        let mut search = Crossing::new(&z, 97, 102, h, &scan).unwrap();
        assert_eq!(search.step(&z, &scan), Some(101));
        let mut no_hit = Crossing::new(&z, 97, 100, h, &scan).unwrap();
        assert_eq!(no_hit.step(&z, &scan), Some(0));
        let shape = [58.0, h, 1.19, 0.065, 0.845, 0.555];
        assert!(scan.sample(&z, 17.0, shape));
        assert_eq!((scan.offset(), scan.count()), (12, 2));
        assert_eq!(scan.samples().len(), 8);
        assert_eq!(scan.samples()[0], 13.0);
        assert_eq!(scan.samples()[4], 14.0);
        let mut real = 0.0;
        let mut expected = [0.0; NOTES.len()];
        for s in scan.samples().chunks_exact(4) {
            let cosine = (s[1] * 17.0_f64.ln()).cos();
            real -= s[2] * cosine;
            expected[s[3] as usize] += s[2].powi(2) * (0.55 - 0.45 * cosine);
        }
        close(real, 0.21601938579232738);
        assert_eq!(scan.energy(), expected);
        assert!(scan.ranks().iter().all(|&r| matches!(r, 0 | 13 | 14)));
        let first_weight = scan.samples()[2];
        for (i, value) in [(2, 0.4), (3, 0.3), (4, 0.2), (5, 0.9)] {
            let mut altered = shape;
            altered[i] = value;
            assert!(scan.sample(&z, 17.125, altered));
            assert_ne!(scan.samples()[2], first_weight);
        }
    }

    #[test]
    fn open_endpoints_and_flat_handles_clear_the_whole_chord() {
        let z = [1.0, 2.0, 3.0, 4.0];
        let mut scan = Scan::new(&z, NOTES, 5.0, AREA).unwrap();
        assert!(scan.sample(&z, 2.3, [1., 4., 1.32, 0., 0.02, 1.]));
        assert_eq!((scan.offset(), scan.count()), (1, 2));
        assert_eq!(scan.samples()[0], 2.0);
        assert_eq!(scan.samples()[4], 3.0);
        for shape in [
            [1., 2., 1., 0., 1., 1.],
            [1., 1., 1., 0., 1., 1.],
            [0., 5., 0., 0., 0., 1.],
        ] {
            assert!(scan.sample(&z, 2.0, shape));
            assert_eq!(scan.count(), 0);
            assert!(scan.samples().is_empty());
            assert_eq!(scan.ranks(), [0; NOTES.len()]);
            assert_eq!(scan.energy(), [0.0; NOTES.len()]);
        }
        for invalid in [
            [2., 1., 1., 0., 1., 1.],
            [0., 5., 1., 0.5, 1., 0.4],
            [0., 5., f64::NAN, 0., 1., 1.],
            [0., 5., 1., 0., 1.321, 1.],
        ] {
            assert!(!scan.sample(&z, 2.0, invalid));
        }
    }

    #[test]
    fn precision_preserves_distinct_sources_on_opposite_sides_of_a_pitch_boundary() {
        assert!(Grid::new(5).is_none());
        assert!(Grid::new(20).is_none());
        assert!(Grid::new(19).is_some());
        let grid = Grid::new(6).unwrap();
        assert_eq!(grid.ordinate(2.0 + 1.0 / 128.0), 2.0 + 1.0 / 64.0);
        let z = [1.0, 2.0 - 1.0 / 256.0, 2.0 + 1.0 / 256.0, 4.0];
        let mut scan = Scan::new(&z, &[0.0, 48.0], 5.0, AREA).unwrap();
        assert_eq!(scan.ends(), [2.0]);
        let shape = [1.5, 2.5, 1.19, 0.065, 0.845, 0.555];
        assert!(scan.sample_at(&z, 17.0, shape, Some(grid)));
        let weight = width(0.5, HANDLES);
        assert_eq!(scan.samples(), [2., 2., weight, 0., 3., 2., weight, 1.]);
        assert_eq!(scan.ranks(), [2, 3]);
        let power = weight.powi(2) * (0.55 - 0.45 * (2.0 * 17.0_f64.ln()).cos());
        assert_eq!(scan.energy(), [power, power]);
    }

    #[test]
    fn rounding_to_or_beyond_the_window_leaves_no_active_source() {
        let grid = Grid::new(6);
        let z = [1.00390625, 1.99609375];
        let mut scan = Scan::new(&z, NOTES, 2.0, AREA).unwrap();
        let shape = [1.0, 1.999, 1.19, 0.065, 0.845, 0.555];
        assert!(scan.sample_at(&z, 17., shape, grid));
        assert_eq!(scan.count(), 2);
        assert_eq!(scan.samples(), [1., 1., 0., 0., 2., 2., 0., 4.]);
        assert_eq!(scan.ranks(), [0; NOTES.len()]);
        assert_eq!(scan.energy(), [0.0; NOTES.len()]);
        assert!(scan.preview_at(&z, 17, 2, 2., grid));
        assert_eq!(scan.samples()[6], 0.0);
        assert_eq!(scan.ranks()[4], 0);
    }

    #[test]
    fn crossing_keeps_its_grid_across_yields_and_interleaved_previews() {
        let z: Vec<_> = (1..=BLOCK + 1).map(|n| n as f64 + 1. / 256.).collect();
        let high = (BLOCK + 2) as f64;
        let mut scan = Scan::new(&z, NOTES, high, AREA).unwrap();
        let mut search = Crossing::new(&z, 16, 17, high, &scan)
            .unwrap()
            .on_grid(Grid::new(6).unwrap());
        assert_eq!(search.step(&z, &scan), None);
        assert!(scan.preview_at(&z, 17, z.len(), high, Grid::new(19)));
        let sum: f64 = (1..=z.len())
            .map(|n| {
                let g = n as f64;
                -scan.weight(g * (GRID as f64 / high)) * (g * 17.0_f64.ln()).cos()
            })
            .sum();
        let hit = sum * 2.0 * PI * 17.0_f64.sqrt() / (high * AREA * 17.0_f64.ln()) > 2.0 / 3.0;
        assert_eq!(search.step(&z, &scan), Some(if hit { 17 } else { 0 }));
        close(search.sum, sum);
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

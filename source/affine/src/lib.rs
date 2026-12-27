//! Browser kernel. Each WebAssembly instance owns its buffers. The host
//! copies into exported staging areas and never passes an arbitrary pointer.
mod codec;
mod decode;
mod detector;
mod scheme;
mod spectral;
mod state;

use codec::Layout;
use decode::Decoder;
use detector::Score;
use spectral::{Crossing, Grid, Scan};
use state::{Frame, Inputs, MAX_USERS, MAX_ZEROS, PITCHES};
use std::cell::RefCell;

struct Kernel {
    scratch: Vec<u8>,
    labels: Vec<f64>,
    decoder: Option<Decoder>,
    z: Vec<f64>,
    score: Score,
    scan: Option<Scan>,
    search: Option<Crossing>,
    result: Frame,
    inputs: Inputs,
}

impl Kernel {
    fn new() -> Self {
        Self {
            scratch: vec![0; 65536],
            labels: vec![0.; MAX_USERS],
            decoder: None,
            z: vec![],
            score: Score::default(),
            scan: None,
            search: None,
            result: Frame::empty(),
            inputs: Inputs::new(),
        }
    }

    fn layout(&self, offset: usize, count: usize) -> Option<Layout> {
        let ends = self.scan.as_ref().map_or(&[][..], Scan::ends);
        Layout::new(&self.z, ends, offset, count)
    }

    fn publish(&mut self) -> bool {
        let Some(scan) = self.scan.as_ref() else {
            return false;
        };
        let Some(layout) = self.layout(scan.offset(), scan.count()) else {
            return false;
        };
        let Some(frame) = Frame::encode(layout, scan.offset(), scan.count(), scan.ranks()) else {
            return false;
        };
        self.result = frame;
        true
    }
}

thread_local! {
    static LOCAL: RefCell<Kernel> = RefCell::new(Kernel::new());
}
fn with<R>(action: impl FnOnce(&mut Kernel) -> R) -> R {
    LOCAL.with_borrow_mut(action)
}

#[no_mangle]
pub extern "C" fn scratch_ptr() -> *mut u8 {
    with(|k| k.scratch.as_mut_ptr())
}
#[no_mangle]
pub extern "C" fn scratch_len() -> usize {
    with(|k| k.scratch.len())
}
#[no_mangle]
pub extern "C" fn labels_ptr() -> *mut f64 {
    with(|k| k.labels.as_mut_ptr())
}
#[no_mangle]
pub extern "C" fn labels_len() -> usize {
    with(|k| k.labels.len())
}

#[no_mangle]
pub extern "C" fn decoder_init(parts: usize, size: usize) -> bool {
    with(|k| {
        k.decoder = Decoder::new(parts, size);
        k.decoder.is_some()
    })
}
#[no_mangle]
pub extern "C" fn decoder_feed(part: usize, len: usize) -> bool {
    with(|k| {
        let Some(chunk) = k.scratch.get(..len) else {
            return false;
        };
        k.decoder.as_mut().is_some_and(|d| d.push(part, chunk))
    })
}
#[no_mangle]
pub extern "C" fn decoder_finish() -> usize {
    with(|k| {
        let Some(z) = k.decoder.take().and_then(Decoder::finish) else {
            return 0;
        };
        k.scan = None;
        k.z = z;
        k.z.len()
    })
}

// The worker receives the decoded vector once and reuses it on every scan.
#[no_mangle]
pub extern "C" fn reserve_ordinates(count: usize) -> bool {
    with(|k| {
        if !(1..=MAX_ZEROS).contains(&count) {
            return false;
        }
        k.scan = None;
        k.z.resize(count, 0.);
        true
    })
}
#[no_mangle]
pub extern "C" fn ordinates_ptr() -> *mut f64 {
    with(|k| k.z.as_mut_ptr())
}

#[no_mangle]
pub extern "C" fn score_init(len: usize) -> bool {
    with(|k| {
        let Some(score) = Score::new(len) else {
            return false;
        };
        k.score = score;
        true
    })
}
#[no_mangle]
pub extern "C" fn samples_ptr() -> *mut i16 {
    with(|k| k.score.samples.as_mut_ptr())
}
#[no_mangle]
pub extern "C" fn cuts_ptr() -> *mut u8 {
    with(|k| k.score.cuts.as_mut_ptr())
}
#[no_mangle]
pub extern "C" fn apertures_ptr() -> *mut u8 {
    with(|k| k.score.apertures.as_mut_ptr())
}
/// Legacy ABI for offline crossing candidates, which can be composite.
#[no_mangle]
pub extern "C" fn closed_points() -> i32 {
    with(|k| {
        if k.score.build() {
            k.score.points.len() as i32
        } else {
            -1
        }
    })
}
#[no_mangle]
pub extern "C" fn points_ptr() -> *const u32 {
    with(|k| k.score.points.as_ptr())
}
#[no_mangle]
pub extern "C" fn detected(cell: usize) -> bool {
    with(|k| k.score.passes(cell))
}
/// One transport result. The low byte selects an aperture, the remaining
/// bits hold an integer cell below MAX_CELLS. Zero means end of data.
#[no_mangle]
pub extern "C" fn next_point(cell: usize) -> u32 {
    with(|k| {
        k.score
            .next(cell)
            .map_or(0, |(n, tier)| ((n as u32) << 8) | tier as u32)
    })
}
#[no_mangle]
pub extern "C" fn selected_point(cell: usize) -> u32 {
    with(|k| {
        k.score
            .selection(cell)
            .map_or(0, |(n, tier)| ((n as u32) << 8) | tier as u32)
    })
}
#[no_mangle]
pub extern "C" fn project(n: f64, len: usize, open: bool) -> i32 {
    with(|k| {
        k.labels
            .get_mut(..len)
            .and_then(|labels| scheme::project(n, labels, open))
            .map_or(-1, |n| n as i32)
    })
}

#[no_mangle]
pub extern "C" fn scan_init(height: f64, area: f64) -> bool {
    with(|k| {
        k.search = None;
        k.scan = Scan::new(&k.z, &k.labels[..PITCHES], height, area);
        k.scan.is_some()
    })
}
#[no_mangle]
pub extern "C" fn crossing_start(anchor: u32, last: u32, high: f64) -> bool {
    start_search(anchor, last, high, None)
}
#[no_mangle]
pub extern "C" fn crossing_start_bits(anchor: u32, last: u32, high: f64, bits: u32) -> bool {
    Grid::new(bits).is_some_and(|grid| start_search(anchor, last, high, Some(grid)))
}
fn start_search(anchor: u32, last: u32, high: f64, grid: Option<Grid>) -> bool {
    with(|k| {
        if last as usize >= detector::MAX_CELLS {
            return false;
        }
        k.search = k.scan.as_ref().and_then(|scan| {
            let search = Crossing::new(&k.z, anchor, last, high, scan)?;
            Some(match grid {
                Some(grid) => search.on_grid(grid),
                None => search,
            })
        });
        k.search.is_some()
    })
}
/// -1 means yield, 0 no hit, a positive cell is the first crossing.
#[no_mangle]
pub extern "C" fn crossing_step() -> i32 {
    with(|k| {
        let (Some(search), Some(scan)) = (&mut k.search, &k.scan) else {
            return -2;
        };
        let Some(cell) = search.step(&k.z, scan) else {
            return -1;
        };
        k.search = None;
        cell as i32
    })
}
#[no_mangle]
pub extern "C" fn scan_start(x: u32, count: usize, high: f64) -> bool {
    with(|k| {
        let Some(scan) = k.scan.as_mut() else {
            return false;
        };
        if !scan.start(x, count, high) {
            return false;
        }
        true
    })
}
/// -1 for invalid input, 0 to yield, 1 for a complete score and address frame.
#[no_mangle]
pub extern "C" fn scan_step() -> i32 {
    with(|k| {
        let Some(scan) = k.scan.as_mut() else {
            return -1;
        };
        if !scan.step(&k.z) {
            return 0;
        }
        if scan.score().is_finite() && k.publish() {
            1
        } else {
            -1
        }
    })
}
#[no_mangle]
pub extern "C" fn scan_preview(x: u32, count: usize, high: f64) -> bool {
    with(|k| {
        let Some(scan) = k.scan.as_mut() else {
            return false;
        };
        if !scan.preview(&k.z, x, count, high) {
            return false;
        }
        k.publish()
    })
}
#[no_mangle]
pub extern "C" fn scan_preview_bits(x: u32, count: usize, high: f64, bits: u32) -> bool {
    with(|k| {
        let (Some(scan), Some(grid)) = (k.scan.as_mut(), Grid::new(bits)) else {
            return false;
        };
        scan.preview_at(&k.z, x, count, high, Some(grid)) && k.publish()
    })
}
#[no_mangle]
pub extern "C" fn scan_sample(x: f64) -> bool {
    with(|k| {
        let Some(scan) = k.scan.as_mut() else {
            return false;
        };
        let shape = k.labels[..6].try_into().unwrap();
        scan.sample(&k.z, x, shape) && k.publish()
    })
}
#[no_mangle]
pub extern "C" fn scan_sample_bits(x: f64, bits: u32) -> bool {
    with(|k| {
        let (Some(scan), Some(grid)) = (k.scan.as_mut(), Grid::new(bits)) else {
            return false;
        };
        let shape = k.labels[..6].try_into().unwrap();
        scan.sample_at(&k.z, x, shape, Some(grid)) && k.publish()
    })
}
#[no_mangle]
pub extern "C" fn knots_ptr() -> *const f64 {
    with(|k| {
        k.scan
            .as_ref()
            .map_or(std::ptr::null(), |scan| scan.samples().as_ptr())
    })
}
#[no_mangle]
pub extern "C" fn knots_len() -> usize {
    with(|k| k.scan.as_ref().map_or(0, |scan| scan.samples().len()))
}
#[no_mangle]
pub extern "C" fn aperture_score() -> f64 {
    with(|k| k.scan.as_ref().map_or(f64::NAN, Scan::aperture_score))
}
#[no_mangle]
pub extern "C" fn scan_score() -> f64 {
    with(|k| k.scan.as_ref().map_or(f64::NAN, Scan::score))
}
#[no_mangle]
pub extern "C" fn scan_lead() -> usize {
    with(|k| k.scan.as_ref().map_or(PITCHES, Scan::lead))
}
#[no_mangle]
pub extern "C" fn energy_ptr() -> *const f64 {
    with(|k| {
        k.scan
            .as_ref()
            .map_or(std::ptr::null(), |scan| scan.energy().as_ptr())
    })
}

#[no_mangle]
pub extern "C" fn word_bits() -> usize {
    with(|k| state::width(k.inputs.live.count, k.inputs.len()))
}
#[no_mangle]
pub extern "C" fn result_count() -> usize {
    with(|k| k.result.count)
}
#[no_mangle]
pub extern "C" fn result_offset() -> usize {
    with(|k| k.result.offset)
}
#[no_mangle]
pub extern "C" fn result_ptr() -> *const u8 {
    with(|k| k.result.packed.as_ptr())
}
#[no_mangle]
pub extern "C" fn result_len() -> usize {
    with(|k| k.result.packed.len())
}
#[no_mangle]
pub extern "C" fn select_frame(offset: usize, count: usize, len: usize) -> bool {
    with(|k| {
        let Some(layout) = k.layout(offset, count) else {
            return false;
        };
        k.scratch
            .get(..len)
            .is_some_and(|data| k.inputs.select(layout, offset, count, data))
    })
}
#[no_mangle]
pub extern "C" fn reserve_users(users: usize) -> bool {
    with(|k| k.inputs.resize(users))
}
#[no_mangle]
pub extern "C" fn user_count() -> usize {
    with(|k| k.inputs.len())
}
#[no_mangle]
pub extern "C" fn input_set(channel: usize, active: bool, value: f64) -> bool {
    with(|k| k.inputs.user(channel, active.then_some(value)))
}
#[no_mangle]
pub extern "C" fn input_read(channel: usize) -> f64 {
    with(|k| k.inputs.read(channel).unwrap_or(f64::NAN))
}
#[no_mangle]
pub extern "C" fn source_address(band: usize) -> u32 {
    with(|k| k.inputs.address(band))
}
#[no_mangle]
pub extern "C" fn active_count() -> usize {
    with(|k| k.inputs.live.count)
}
#[no_mangle]
pub extern "C" fn active_offset() -> usize {
    with(|k| k.inputs.live.offset)
}
#[no_mangle]
pub extern "C" fn capture() -> usize {
    with(|k| {
        k.inputs.capture(&mut k.labels);
        k.inputs.live.bits(k.inputs.len())
    })
}
#[no_mangle]
pub extern "C" fn active_ptr() -> *const u8 {
    with(|k| k.inputs.snapshot.as_ptr())
}
#[no_mangle]
pub extern "C" fn restore(
    offset: usize,
    count: usize,
    len: usize,
    users: usize,
    bits: usize,
) -> bool {
    with(|k| {
        let Some(layout) = k.layout(offset, count) else {
            return false;
        };
        let Some(values) = k.labels.get(..users) else {
            return false;
        };
        if bits != layout.bits(users) {
            return false;
        }
        k.scratch
            .get(..len)
            .is_some_and(|data| k.inputs.restore(layout, offset, count, data, values))
    })
}

//! Browser kernel. Each WebAssembly instance owns its buffers. The host
//! copies into exported staging areas and never passes an arbitrary pointer.
mod decode;
mod scheme;
mod spectral;
mod state;

use decode::Decoder;
use scheme::Score;
use spectral::Scan;
use state::{Frame, Inputs, MAX_ZEROS, PITCHES};
use std::cell::RefCell;

struct Kernel {
    scratch: Vec<u8>,
    labels: Vec<f64>,
    decoder: Option<Decoder>,
    z: Vec<f64>,
    score: Score,
    scan: Option<Scan>,
    count: usize,
    result: Frame,
    inputs: Inputs,
}

impl Kernel {
    fn new() -> Self {
        Self {
            scratch: vec![0; 65536],
            labels: vec![0.; 1024],
            decoder: None,
            z: vec![],
            score: Score::default(),
            scan: None,
            count: 0,
            result: Frame::empty(),
            inputs: Inputs::new(),
        }
    }

    fn publish(&mut self) -> bool {
        let Some(scan) = self.scan.as_ref() else {
            return false;
        };
        let Some(frame) = Frame::encode(self.count, scan.ranks()) else {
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
        k.scan = Scan::new(&k.z, &k.labels[..PITCHES], height, area);
        k.scan.is_some()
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
        k.count = count;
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
        k.count = count;
        k.publish()
    })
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
pub extern "C" fn word_bits(count: usize) -> usize {
    if count <= MAX_ZEROS {
        state::width(count)
    } else {
        0
    }
}
#[no_mangle]
pub extern "C" fn result_count() -> usize {
    with(|k| k.result.count)
}
#[no_mangle]
pub extern "C" fn result_ptr() -> *const u8 {
    with(|k| k.result.packed().as_ptr())
}
#[no_mangle]
pub extern "C" fn result_len() -> usize {
    with(|k| k.result.packed().len())
}
#[no_mangle]
pub extern "C" fn select_frame(count: usize, len: usize) -> bool {
    with(|k| {
        k.scratch
            .get(..len)
            .is_some_and(|data| k.inputs.select(count, data))
    })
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
pub extern "C" fn activity() -> u32 {
    with(|k| k.inputs.live.activity())
}
#[no_mangle]
pub extern "C" fn source_address(band: usize) -> u32 {
    with(|k| k.inputs.live.address(band))
}
#[no_mangle]
pub extern "C" fn active_count() -> usize {
    with(|k| k.inputs.live.count)
}
#[no_mangle]
pub extern "C" fn active_ptr() -> *const u8 {
    with(|k| k.inputs.live.packed().as_ptr())
}
#[no_mangle]
pub extern "C" fn active_len() -> usize {
    with(|k| k.inputs.live.packed().len())
}

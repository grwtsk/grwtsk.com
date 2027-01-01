//! Direct light for moving buds and wire joints. Choose a cell width of
//! one mean lamp diameter so escaping buds never coarsen the central bins.
use std::arch::wasm32::{f64x2, f64x2_add, f64x2_extract_lane, f64x2_mul, f64x2_splat};
use std::{mem::size_of, slice};

type Point = [f32; 3];
type Wave = [[f64; 2]; 3];

#[repr(C)]
pub struct Lamp {
    origin: [f64; 3],
    radius: f64,
    slot: f64,
    wave: Wave,
}

// Promote each distinct receiver once during binning. Reuse its exact f64
// coordinates in every overlapping lamp's distance and phase evaluation.
struct Target {
    point: [f64; 3],
    id: usize,
}

// Only the storage wraps. A candidate from another tile still needs to
// pass the exact 3D distance test below before it receives any light.
const SIDE: usize = 32;
const CELLS: usize = SIDE * SIDE * SIDE;
fn bin(i: i32) -> usize {
    i as usize & (SIDE - 1)
}

fn place(p: Point, scale: f64) -> usize {
    let [x, y, z] = p.map(|v| bin((v as f64 * scale).floor() as i32));
    (x * SIDE + y) * SIDE + z
}

// Evaluate cos(2√q) and sinc(2√q) together in two f64 lanes. The
// support bound 0 ≤ q < 1 keeps the first omitted Taylor terms below
// 3e-17 without any argument reduction.
fn phase(q: f64) -> (f64, f64) {
    const fn coefficients() -> [[f64; 2]; 12] {
        let mut c = [[1.; 2]; 12];
        let mut i = 1;
        while i < 12 {
            let n = 2 * i;
            c[i][0] = c[i - 1][0] * (-4.) / ((n - 1) * n) as f64;
            c[i][1] = c[i][0] / (n + 1) as f64;
            i += 1;
        }
        c
    }
    const COEFF: [[f64; 2]; 12] = coefficients();
    let mut xy = f64x2_splat(0.);
    for [x, y] in COEFF.into_iter().rev() {
        xy = f64x2_add(f64x2(x, y), f64x2_mul(f64x2_splat(q), xy));
    }
    (
        2. * q.sqrt() * f64x2_extract_lane::<1>(xy),
        f64x2_extract_lane::<0>(xy),
    )
}

fn illuminate(lamp: &Lamp, cells: &[usize], targets: &[Target], sums: &mut [Wave], scale: f64) {
    let [x, y, z] = lamp.origin;
    let r = lamp.radius;
    let limit = r * r;
    let mut visit = |start: usize, end: usize| {
        for (t, channels) in targets[start..end].iter().zip(&mut sums[start..end]) {
            let dx = t.point[0] - x;
            let dy = t.point[1] - y;
            let dz = t.point[2] - z;
            let d2 = dx * dx + dy * dy + dz * dz;
            if d2 >= limit || t.id as f64 == lamp.slot {
                continue;
            }
            let q = d2 / limit;
            let gain = (1.0 - q * q) / (1.0 + (97.0 / 32.0) * q).sqrt();
            let (sin, cos) = phase(q);
            let (re, im) = (gain * cos, gain * sin);
            for (sum, &[a, b]) in channels.iter_mut().zip(&lamp.wave) {
                sum[0] += re * a - im * b;
                sum[1] += im * a + re * b;
            }
        }
    };
    let lo = lamp.origin.map(|v| ((v - r) * scale).floor() as i32);
    let hi = lamp.origin.map(|v| ((v + r) * scale).floor() as i32);
    // A source covering a full tile can meet the same bin twice. In
    // that case visit every unique receiver once, in one contiguous run.
    if (0..3).any(|k| hi[k].saturating_sub(lo[k]) >= SIDE as i32) {
        visit(0, targets.len());
        return;
    }
    // The entire z interval occupies one or two contiguous spans.
    let start = bin(lo[2]);
    let end = bin(hi[2]) + 1;
    for a in lo[0]..=hi[0] {
        for b in lo[1]..=hi[1] {
            let row = (bin(a) * SIDE + bin(b)) * SIDE;
            if end > start {
                visit(cells[row + start], cells[row + end]);
            } else {
                visit(cells[row + start], cells[row + SIDE]);
                visit(cells[row], cells[row + end]);
            }
        }
    }
}

// All limbs meeting at a joint receive the same light. A hash collision
// merely loses a reuse opportunity. Compare all coordinates before reusing.
fn joints(
    points: &[Point],
    cells: &mut [usize],
    scale: f64,
    links: &mut [usize],
    cache: &mut [usize],
    buds: bool,
) -> usize {
    let mut n = 0;
    cache.fill(usize::MAX);
    for (id, &point) in points.iter().enumerate() {
        if !buds {
            let [x, y, z] = point.map(f32::to_bits);
            let key = x ^ y.rotate_left(11) ^ z.rotate_left(22);
            let slot = &mut cache[key as usize % cache.len()];
            if *slot != usize::MAX && points[*slot] == point {
                links[id] = *slot;
                continue;
            }
            *slot = id;
        }
        links[id] = id;
        cells[place(point, scale)] += 1;
        n += 1;
    }
    n
}

const _: () = assert!(size_of::<Lamp>() == 88 && size_of::<Target>() == 32);

/// # Safety
/// JS provides count packed lamps, 104 bytes per visible receiver and a
/// table of CELLS + 1 u32 offsets. The first 12 bytes per receiver hold
/// contiguous xyz on entry and contiguous RGB on return.
#[no_mangle]
pub unsafe extern "C" fn receive(base: *mut Lamp, count: usize, len: usize, buds: bool) {
    let lamps = slice::from_raw_parts(base, count);
    let ptr = base.add(count).cast::<usize>();
    let points = slice::from_raw_parts_mut(ptr.cast::<Point>(), len);
    let links = slice::from_raw_parts_mut(ptr.add(3 * len), len);
    let cache = slice::from_raw_parts_mut(ptr.add(4 * len), 2 * len);
    let targets = slice::from_raw_parts_mut(ptr.add(6 * len).cast::<Target>(), len);
    let sums = slice::from_raw_parts_mut(ptr.add(14 * len).cast::<Wave>(), len);
    let cells = slice::from_raw_parts_mut(ptr.add(26 * len), CELLS + 1);
    let scale = count as f64 / (lamps.iter().map(|l| l.radius).sum::<f64>() * 2.0);
    cells.fill(0);
    let n = joints(points, cells, scale, links, cache, buds);
    // Convert bin counts to end offsets, then fill backwards. The offsets
    // become the beginning of each bin once all joints are placed.
    for i in 1..=CELLS {
        cells[i] += cells[i - 1];
    }
    for (id, &point) in points.iter().enumerate() {
        if links[id] != id {
            continue;
        }
        let key = place(point, scale);
        cells[key] -= 1;
        targets[cells[key]] = Target {
            point: point.map(f64::from),
            id,
        };
    }
    sums[..n].fill([[0.0; 2]; 3]);
    // Keep the original source order. Square only after all signed waves arrive.
    for lamp in lamps {
        illuminate(lamp, cells, &targets[..n], &mut sums[..n], scale);
    }
    for (t, sum) in targets[..n].iter().zip(sums) {
        points[t.id] = sum.map(|[re, im]| (re * re + im * im) as f32);
    }
    if !buds {
        for (j, &id) in links.iter().enumerate() {
            points[j] = points[id];
        }
    }
}

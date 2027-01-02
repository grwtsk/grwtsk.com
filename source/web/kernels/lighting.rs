//! Signed RGB interference, in world coordinates. The JS side supplies the
//! normalized quadrature table and a zero-padded lattice for this frame.
use std::arch::wasm32::*;
use std::slice;

type Rgb = [f64; 3];
type Complex = [f64; 2];

#[repr(C)]
struct Lamp {
    position: [f64; 3],
    radius: f64,
    wave: [Complex; 3],
}

impl Lamp {
    fn left(&self) -> f64 {
        self.position[0] - self.radius
    }
}

// Each mask records which members of an x-sorted 64-lamp group
// start at or below a given bin along y, -y, z or -z. Opposite
// directions give both ends of the interval test. Clamping outliers
// into the edge bins only introduces extra candidates, never a cutoff.
const BINS: usize = 64;
fn bounds(lamp: &Lamp, scale: f64, upper: bool) -> [usize; 4] {
    let [_, y, z] = lamp.position;
    // Round the test outwards even when two surfaces almost touch.
    let r = lamp.radius * (1. + 4. * f64::EPSILON);
    let shift = if upper { r } else { -r };
    let bin = |x: f64| (((x + shift) * scale + (BINS / 2) as f64) as usize).min(BINS - 1);
    [
        bin(y),
        BINS + bin(-y),
        2 * BINS + bin(z),
        3 * BINS + bin(-z),
    ]
}

// Four-point Lagrange interpolation. Slide the stencil at the edge rather
// than duplicating an endpoint, which would flatten the first derivative.
#[inline]
fn stencil(t: f64, intervals: usize) -> (usize, [f64; 4]) {
    let q = t * intervals as f64;
    let i = (q as usize).saturating_sub(1).min(intervals - 3);
    let x = q - i as f64;
    let (a, b, c) = (x - 1., x - 2., x - 3.);
    (
        i,
        [
            -a * b * c / 6.,
            x * b * c / 2.,
            -x * a * c / 2.,
            x * a * b / 6.,
        ],
    )
}

struct Table<'a> {
    pairs: &'a [Complex],
    n: usize,
}

impl Table<'_> {
    #[inline]
    fn overlap(&self, a: f64, b: f64, d: f64) -> Complex {
        let (chart, t) = if d <= b - a {
            (0, if a == b { 0. } else { d / (b - a) })
        } else {
            (self.n + 1, (d - (b - a)) / (2. * a))
        };
        let (i, u) = stencil(a / b, self.n);
        let (j, v) = stencil(t, self.n);
        // Interpolate real and imaginary parts together in the same order.
        let mut sum = f64x2_splat(0.);
        let v = v.map(|x| f64x2_splat(x));
        for (k, weight) in u.into_iter().enumerate() {
            let index = (chart + i + k) * (self.n + 1) + j;
            let row = &self.pairs[index..index + 4];
            let term = |k: usize| f64x2_mul(v[k], f64x2(row[k][0], row[k][1]));
            let dot = f64x2_add(f64x2_add(f64x2_add(term(0), term(1)), term(2)), term(3));
            sum = f64x2_add(sum, f64x2_mul(f64x2_splat(weight), dot));
        }
        let z = f64x2_mul(sum, f64x2_splat(a * a * a));
        [f64x2_extract_lane::<0>(z), f64x2_extract_lane::<1>(z)]
    }
}

struct Field<'a> {
    grid: &'a mut [Rgb],
    origin: [f64; 3],
    scale: f64,
    line: usize,
    plane: usize,
    high: [f64; 3],
    pad: f64,
    outer: &'a mut [[f64; 6]],
    used: usize,
}

#[inline]
fn basis(t: f64) -> [f64; 4] {
    let u = 1. - t;
    [
        u * u * u / 6.,
        (4. + t * t * (3. * t - 6.)) / 6.,
        (4. + u * u * (3. * u - 6.)) / 6.,
        t * t * t / 6.,
    ]
}

impl Field<'_> {
    fn add(&mut self, p: [f64; 3], rgb: Rgb) {
        let xyz = p.map(|x| x * self.scale);
        if (0..3).any(|k| xyz[k] < self.origin[k] + self.pad || xyz[k] >= self.high[k]) {
            if let Some(out) = self.outer.get_mut(self.used) {
                *out = [p[0], p[1], p[2], rgb[0], rgb[1], rgb[2]];
            }
            self.used += 1;
            return;
        }
        let [x, y, z] = std::array::from_fn(|c| (xyz[c].floor() - self.origin[c] - 1.) as usize);
        let [wx, wy, wz] = xyz.map(|q| basis(q - q.floor()));
        // Pair adjacent components in the interleaved RGB row. Four
        // cells pack as RG BR GB RG BR GB. Keep (wz * wy) * wx
        // ahead of multiplication by the color, as in the scalar path.
        let [r, g, b] = rgb;
        let channels = [f64x2(r, g), f64x2(b, r), f64x2(g, b)];
        let wx = std::array::from_fn::<_, 6, _>(|i| f64x2(wx[2 * i / 3], wx[(2 * i + 1) / 3]));
        let first = z * self.plane + y * self.line + x;
        for (k, wk) in wz.into_iter().enumerate() {
            for (j, wj) in wy.into_iter().enumerate() {
                let start = first + k * self.plane + j * self.line;
                let yz = wk * wj;
                let row = &mut self.grid[start..start + 4];
                let ptr = row.as_mut_ptr().cast::<v128>();
                for i in 0..6 {
                    let w = f64x2_mul(f64x2_splat(yz), wx[i]);
                    let delta = f64x2_mul(w, channels[i % 3]);
                    // SAFETY: The checked row is exactly six 16-byte pairs.
                    // Wasm v128 loads and stores permit unaligned addresses.
                    unsafe {
                        let p = ptr.add(i);
                        v128_store(p, f64x2_add(v128_load(p), delta));
                    }
                }
            }
        }
    }
}

// The grid has a zero border through all four steps in each direction.
// Disjoint slices let LLVM vectorize adjacent RGB components in pairs.
fn heat(src: &[f64], dst: &mut [f64], stride: usize) {
    let end = src.len() - stride;
    dst[..stride].fill(0.);
    dst[end..].fill(0.);
    let middle = &src[stride..end];
    let low = &src[..end - stride];
    let high = &src[2 * stride..];
    for (i, value) in dst[stride..end].iter_mut().enumerate() {
        *value = (low[i] + 4. * middle[i] + high[i]) * (1. / 6.);
    }
}

fn sort_lamps(lamps: &mut [Lamp]) {
    lamps.sort_unstable_by(|a, b| a.left().total_cmp(&b.left()));
}

// Both paths share the ordered mask sweep. Inline the consumer so the
// CPU integrator never needs to materialize an intermediate pair list.
#[inline]
fn visit_pairs<const INCLUSIVE_EDGE: bool>(
    lamps: &[Lamp],
    scale: f64,
    flags: &mut [u64],
    mut emit: impl FnMut(usize, usize, f64),
) {
    if lamps.len() < 2 {
        return;
    }
    let words = lamps.len().div_ceil(64);
    // At very large coordinates x +/- radius can round back to x. Let
    // the GPU prepass use the exact squared-distance test for ties while
    // preserving the original early exit of the volume integrator.
    let past = |left: f64, end: f64| {
        if INCLUSIVE_EDGE {
            left > end
        } else {
            left >= end
        }
    };
    flags.fill(0);
    let resolution = 8. * scale;
    for (j, lamp) in lamps.iter().enumerate() {
        for idx in bounds(lamp, resolution, false) {
            flags[idx * words + j / 64] |= 1u64 << (j % 64);
        }
    }
    for block in flags.chunks_exact_mut(BINS * words) {
        for i in words..block.len() {
            block[i] |= block[i - words];
        }
    }
    for (i, lamp) in lamps.iter().enumerate() {
        let [a, b, c, d] = bounds(lamp, resolution, true).map(|idx| idx * words);
        let end = lamp.position[0] + lamp.radius;
        let [x, y, z] = lamp.position;

        // Visit surviving bits strictly in the original j = i+1..count order.
        let mut from = !0u64 << ((i + 1) % 64);
        'pairs: for w in (i + 1) / 64..words {
            if past(lamps[w * 64].left(), end) {
                break;
            }
            let mut mask = from & flags[a + w] & flags[b + w] & flags[c + w] & flags[d + w];
            from = !0;
            while mask != 0 {
                let j = w * 64 + mask.trailing_zeros() as usize;
                mask &= mask - 1;

                let other = &lamps[j];
                if past(other.left(), end) {
                    break 'pairs;
                }
                let dx = x - other.position[0];
                let dy = y - other.position[1];
                let dz = z - other.position[2];
                let square = dx * dx + dy * dy + dz * dz;
                let limit = lamp.radius + other.radius;
                if square >= limit * limit {
                    continue;
                }
                emit(i, j, square);
            }
        }
    }
}

/// # Safety
/// The caller reserves two (n+1)² complex charts, one RGB result, count
/// packed lamps, count RGB deposits, one grid of nx*ny*nz RGB cells,
/// scratch for a second grid or the sweep masks (whichever is larger), then
/// capacity exterior contributions (position and signed RGB) in that order.
#[no_mangle]
pub unsafe extern "C" fn integrate(
    base: *mut f64,
    n: usize,
    count: usize,
    unit: f64,
    scale: f64,
    nx: usize,
    ny: usize,
    nz: usize,
    ox: f64,
    oy: f64,
    oz: f64,
    pad: f64,
    capacity: usize,
) -> usize {
    let entries = 2 * (n + 1) * (n + 1);
    let table = Table {
        pairs: slice::from_raw_parts(base.cast(), entries),
        n,
    };
    let result = base.add(entries * 2);
    let input = result.add(3).cast::<Lamp>();
    let lamps = slice::from_raw_parts_mut(input, count);
    let deposits = input.add(count).cast::<Rgb>();
    let local = slice::from_raw_parts_mut(deposits, count);
    let grid = slice::from_raw_parts_mut(deposits.add(count), nx * ny * nz);
    let words = count.div_ceil(64);
    let scratch = deposits.add(count + nx * ny * nz).cast::<f64>();
    let masks = 4 * BINS * words;
    let outer =
        slice::from_raw_parts_mut(scratch.add((3 * grid.len()).max(masks)).cast(), capacity);
    grid.fill([0.; 3]);
    let mut field = Field {
        grid,
        origin: [ox, oy, oz],
        scale,
        line: nx,
        plane: nx * ny,
        high: [
            ox + nx as f64 - pad - 1.,
            oy + ny as f64 - pad - 1.,
            oz + nz as f64 - pad - 1.,
        ],
        pad,
        outer,
        used: 0,
    };
    sort_lamps(lamps);
    let mut power = [0.; 3];
    for (i, lamp) in lamps.iter().enumerate() {
        let r = lamp.radius;
        let volume = unit * r * r * r;
        for c in 0..3 {
            let [x, y] = lamp.wave[c];
            local[i][c] = volume * (x * x + y * y);
            power[c] += local[i][c];
        }
    }

    // Reuse the heat scratch until all pair deposits are complete.
    // One bin per eighth of a lattice cell resolves the dense core.
    let flags = slice::from_raw_parts_mut(scratch.cast::<u64>(), masks);
    visit_pairs::<false>(lamps, scale, flags, |i, j, square| {
        let (lamp, other) = (&lamps[i], &lamps[j]);
        let (a, b, small) = if lamp.radius <= other.radius {
            (lamp, other, i)
        } else {
            (other, lamp, j)
        };
        let d = square.sqrt();
        let [re, im] = table.overlap(a.radius, b.radius, d);
        let rgb = std::array::from_fn(|c| {
            let ([ar, ai], [br, bi]) = (a.wave[c], b.wave[c]);
            2. * ((ar * br + ai * bi) * re - (ai * br - ar * bi) * im)
        });
        for c in 0..3 {
            power[c] += rgb[c];
        }
        if d <= b.radius - a.radius {
            // Containment deposits at the smaller lamp's center. Sum
            // those signed terms before applying its spline just once.
            for c in 0..3 {
                local[small][c] += rgb[c];
            }
        } else {
            let t = (d - b.radius + a.radius) / (2. * d);
            let p = std::array::from_fn(|c| a.position[c] + t * (b.position[c] - a.position[c]));
            field.add(p, rgb);
        }
    });
    for (lamp, rgb) in lamps.iter().zip(local) {
        field.add(lamp.position, *rgb);
    }
    result.cast::<Rgb>().write(power.map(|x| x.max(0.)));
    let used = field.used;
    let flat = grid.as_flattened_mut();
    let work = slice::from_raw_parts_mut(scratch, flat.len());
    for stride in [3, 3 * nx, 3 * nx * ny] {
        for _ in 0..2 {
            heat(flat, work, stride);
            heat(work, flat, stride);
        }
    }
    used
}

// Two vec4<f32> values per GPU invocation. The first padding word holds
// the bucket until the stable scatter, then both padding words are zero.
#[repr(C)]
#[derive(Clone, Copy)]
struct Term {
    coordinate: [f32; 3],
    distance: f32,
    indices: [f32; 2],
    cell: usize,
    padding: u32,
}

const _: () = assert!(size_of::<Term>() == 32 && size_of::<Lamp>() == 80);

/// Enumerate the same support intersections without quadrature or deposition.
/// The first wave component stores the index in the original lamp buffer.
/// Returns the required term count even if capacity was insufficient.
///
/// # Safety
/// The caller reserves count lamps, 256 u64 masks per group of 64 lamps,
/// nx*ny*nz+1 u32 prefix offsets, then two capacity-sized Term buffers.
#[no_mangle]
pub unsafe extern "C" fn gpu_pairs(
    base: *mut f64,
    count: usize,
    scale: f64,
    nx: usize,
    ny: usize,
    nz: usize,
    ox: f64,
    oy: f64,
    oz: f64,
    pad: f64,
    capacity: usize,
) -> usize {
    let input = base.cast::<Lamp>();
    let lamps = slice::from_raw_parts_mut(input, count);
    let masks = 4 * BINS * count.div_ceil(64);
    let bits = input.add(count).cast::<u64>();
    let flags = slice::from_raw_parts_mut(bits, masks);
    let cells = nx * ny * nz;
    let prefix = bits.add(masks).cast::<usize>();
    let starts = slice::from_raw_parts_mut(prefix, cells + 1);
    let work = prefix.add(cells + 1).cast::<Term>();
    let staged = slice::from_raw_parts_mut(work, capacity);
    let output = slice::from_raw_parts_mut(work.add(capacity), capacity);

    sort_lamps(lamps);
    starts.fill(0);
    let origin = [ox, oy, oz];
    let high = [
        ox + nx as f64 - pad - 1.,
        oy + ny as f64 - pad - 1.,
        oz + nz as f64 - pad - 1.,
    ];
    let mut used = 0usize;
    let mut record = |a: &Lamp, b: &Lamp, square: f64| {
        let index = used;
        used = used.saturating_add(1);
        if index >= capacity {
            return;
        }
        let distance = square.sqrt();
        let point = if distance <= b.radius - a.radius {
            a.position
        } else {
            let t = (distance - b.radius + a.radius) / (2. * distance);
            std::array::from_fn(|k| a.position[k] + t * (b.position[k] - a.position[k]))
        };
        let xyz = point.map(|v| v * scale);
        // Keep the entire classification in f64. A rounded f32 coordinate
        // close to a face must not move a contribution to its neighbor.
        let (cell, coordinate) = if (0..3).any(|k| xyz[k] < origin[k] + pad || xyz[k] >= high[k]) {
            (cells, xyz.map(|v| v as f32))
        } else {
            let [x, y, z] = std::array::from_fn(|k| (xyz[k].floor() - origin[k]) as usize);
            (x + nx * (y + ny * z), xyz.map(|v| (v - v.floor()) as f32))
        };
        starts[cell] += 1;
        staged[index] = Term {
            coordinate,
            distance: distance as f32,
            indices: [a.wave[0][0] as f32, b.wave[0][0] as f32],
            cell,
            padding: 0,
        };
    };
    visit_pairs::<true>(lamps, scale, flags, |i, j, square| {
        let (a, b) = (&lamps[i], &lamps[j]);
        if a.radius <= b.radius {
            record(a, b, square);
        } else {
            record(b, a, square);
        }
    });
    for lamp in lamps.iter() {
        record(lamp, lamp, 0.);
    }
    if used > capacity {
        return used;
    }

    // Inclusive ends become exclusive starts during reverse scatter. The
    // final bucket holds all exterior terms in the original visit order,
    // making its start the sentinel for the dense GPU dispatches.
    let mut end = 0;
    for offset in starts.iter_mut() {
        end += *offset;
        *offset = end;
    }
    for &term in staged[..used].iter().rev() {
        let offset = &mut starts[term.cell];
        *offset -= 1;
        output[*offset] = Term { cell: 0, ..term };
    }
    used
}

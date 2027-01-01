//! Receiver profiles for the cubic heat field. The dense grid and each
//! exterior contribution have distinct summation orders in diffuse-field.js.
//! Keep both, including the float32 rounding before the display transform.
use std::slice;

type Rgb = [f64; 3];
type Point = [f32; 6];
type Pixel = [f32; 4];

#[repr(C)]
struct Deposit {
    cell: [f64; 3],
    power: Rgb,
    taps: [[f64; 18]; 3],
}

#[repr(C)]
#[derive(Clone, Copy)]
struct Entry {
    index: usize,
    end: usize,
    next: usize,
}

#[repr(C)]
pub struct Header {
    scale: f64,
    reference: f64,
    size: [f64; 3],
    origin: [f64; 3],
}

struct Field<'a> {
    grid: &'a [Rgb],
    deposits: &'a [Deposit],
    head: &'a [usize],
    entries: &'a [Entry],
    size: [i32; 3],
    origin: [i32; 3],
    scale: f64,
    reference: f64,
}

const BUCKETS: usize = 512;
const _: () = assert!(size_of::<Deposit>() == 60 * 8 && size_of::<Entry>() == 12);

#[inline]
fn bucket(x: i32, y: i32, z: i32) -> usize {
    ((x & 7) + ((y & 7) << 3) + ((z & 7) << 6)) as usize
}

/// # Safety
/// JS supplies eight header doubles, the dense grid, 60 doubles per
/// deposit, 512 bucket indices and room for 27 entries per deposit.
#[no_mangle]
pub unsafe extern "C" fn prepare(header: *mut Header, count: usize) {
    let size = (*header)
        .size
        .map(|x| x as usize)
        .into_iter()
        .product::<usize>();
    let data = header.add(1).cast::<Rgb>().add(size).cast::<Deposit>();
    let deposits = slice::from_raw_parts(data, count);
    let table = data.add(count).cast::<usize>();
    let head = slice::from_raw_parts_mut(table, BUCKETS);
    let entries = slice::from_raw_parts_mut(table.add(BUCKETS).cast::<Entry>(), 27 * count);
    head.fill(usize::MAX);
    let mut used = 0;
    // Reverse insertion gives every receiver the original deposit order.
    // A support spans at most three eight-cell blocks on any axis. The
    // modulo-eight hash never inserts one contribution twice in a bucket.
    // Adjacent interference terms at a shared cell reuse one lookup.
    // Still integrate each term individually in its original order.
    let mut end = count;
    while end != 0 {
        let mut index = end - 1;
        let d = &deposits[index];
        while index > 0 && deposits[index - 1].cell == d.cell {
            index -= 1;
        }
        let [i, j, k] = d.cell.map(|x| x as i32);
        for x in (i - 7) >> 3..=(i + 7) >> 3 {
            for y in (j - 7) >> 3..=(j + 7) >> 3 {
                for z in (k - 7) >> 3..=(k + 7) >> 3 {
                    let slot = bucket(x, y, z);
                    entries[used] = Entry {
                        index,
                        end,
                        next: head[slot],
                    };
                    head[slot] = used;
                    used += 1;
                }
            }
        }
        end = index;
    }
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

#[inline]
fn gather(w: &[f64; 4], taps: &[f64; 18], offset: usize) -> f64 {
    let r = &taps[offset..offset + 4];
    w[0] * r[0] + w[1] * r[1] + w[2] * r[2] + w[3] * r[3]
}

impl Field<'_> {
    fn sample(&self, p: [f64; 3], contrast: bool) -> Pixel {
        let xyz = p.map(|x| x * self.scale);
        let cell = xyz.map(|x| x.floor() as i32);
        let [wx, wy, wz] = std::array::from_fn(|k| basis(xyz[k] - cell[k] as f64));
        let [x, y, z] = std::array::from_fn(|k| cell[k] - self.origin[k] - 1);
        let [nx, ny, nz] = self.size;
        let mut rgb = [0.; 3];
        if x >= -3 && x < nx && y >= -3 && y < ny && z >= -3 && z < nz {
            for c in (-z).max(0)..4.min(nz - z) {
                for b in (-y).max(0)..4.min(ny - y) {
                    let f = ((z + c) * ny + y + b) * nx + x;
                    let yz = wz[c as usize] * wy[b as usize];
                    if x >= 0 && x + 3 < nx {
                        let row = &self.grid[f as usize..f as usize + 4];
                        for k in 0..3 {
                            rgb[k] += yz
                                * (row[0][k] * wx[0]
                                    + row[1][k] * wx[1]
                                    + row[2][k] * wx[2]
                                    + row[3][k] * wx[3]);
                        }
                    } else {
                        for a in (-x).max(0)..4.min(nx - x) {
                            let w = yz * wx[a as usize];
                            let row = self.grid[(f + a) as usize];
                            for k in 0..3 {
                                rgb[k] += w * row[k];
                            }
                        }
                    }
                }
            }
        }
        if !self.deposits.is_empty() && xyz.iter().any(|v| v.abs() >= 10.) {
            let [i, j, k] = cell;
            let mut slot = self.head[bucket(i >> 3, j >> 3, k >> 3)];
            while slot != usize::MAX {
                let entry = self.entries[slot];
                slot = entry.next;
                let d = &self.deposits[entry.index];
                let [dx, dy, dz] = std::array::from_fn(|k| cell[k] as f64 - d.cell[k]);
                if dx.abs() > 7. || dy.abs() > 7. || dz.abs() > 7. {
                    continue;
                }
                let [a, b, c] = [dx, dy, dz].map(|d| (d + 7.) as usize);
                for source in &self.deposits[entry.index..entry.end] {
                    let w = gather(&wx, &source.taps[0], a)
                        * gather(&wy, &source.taps[1], b)
                        * gather(&wz, &source.taps[2], c);
                    for k in 0..3 {
                        rgb[k] += w * source.power[k];
                    }
                }
            }
        }
        let [r, g, b] = rgb.map(|v| ((v / self.reference).max(0.) as f32) as f64);
        let y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        let peak = r.max(g).max(b);
        let span = peak - r.min(g).min(b);
        let energy = if contrast {
            ((0.18 + y) / (1. + y)).sqrt() as f32
        } else {
            1.
        };
        if span > 0. {
            let gain = (peak / span).sqrt();
            let tint = |v: f64| (y + gain * (v - y)) as f32;
            [energy, tint(r), tint(g), tint(b)]
        } else {
            [energy, r as f32, g as f32, b as f32]
        }
    }
}

/// # Safety
/// The prepared field is followed by count six-float endpoints and either
/// one parent index (branches) or six control floats per curve. Output
/// stores divisions + 1 four-float samples per curve, disjoint from input.
#[no_mangle]
pub unsafe extern "C" fn shade(
    header: *const Header,
    n: usize,
    points: *const Point,
    output: *mut Pixel,
    count: usize,
    divisions: usize,
    interior: f64,
    contrast: bool,
) {
    let size = (*header)
        .size
        .map(|x| x as usize)
        .into_iter()
        .product::<usize>();
    let grid = header.add(1).cast::<Rgb>();
    let data = grid.add(size).cast::<Deposit>();
    let table = data.add(n).cast::<usize>();
    let field = Field {
        grid: slice::from_raw_parts(grid, size),
        deposits: slice::from_raw_parts(data, n),
        head: slice::from_raw_parts(table, BUCKETS),
        entries: slice::from_raw_parts(table.add(BUCKETS).cast::<Entry>(), 27 * n),
        size: (*header).size.map(|x| x as i32),
        origin: (*header).origin.map(|x| x as i32),
        scale: (*header).scale,
        reference: (*header).reference,
    };
    let xyz = slice::from_raw_parts(points, count);
    let out = slice::from_raw_parts_mut(output, count * (divisions + 1));
    if divisions == 1 {
        let parents = slice::from_raw_parts(points.add(count).cast::<i32>(), count);
        for (i, p) in xyz.iter().enumerate() {
            out[2 * i] = if parents[i] < 0 {
                field.sample(std::array::from_fn(|k| p[k] as f64), contrast)
            } else {
                out[2 * parents[i] as usize + 1]
            };
            out[2 * i + 1] = field.sample(std::array::from_fn(|k| p[k + 3] as f64), contrast);
        }
    } else {
        let handles = slice::from_raw_parts(points.add(count), count);
        for (i, (p, h)) in xyz.iter().zip(handles).enumerate() {
            if interior > 0.
                && (0..6).all(|k| (p[k] as f64).abs() < interior && (h[k] as f64).abs() < interior)
            {
                continue;
            }
            for k in 0..=divisions {
                let t = k as f64 / divisions as f64;
                let u = 1. - t;
                let (a, b, c, d) = (u * u * u, 3. * u * u * t, 3. * u * t * t, t * t * t);
                let point = std::array::from_fn(|j| {
                    a * p[j] as f64 + b * h[j] as f64 + c * h[j + 3] as f64 + d * p[j + 3] as f64
                });
                out[i * (divisions + 1) + k] = field.sample(point, contrast);
            }
        }
    }
}

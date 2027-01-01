//! Signed RGB interference, in world coordinates. The JS side supplies the
//! normalized quadrature table and a zero-padded lattice for this frame.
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
        let mut sum = [0.; 2];
        for (k, weight) in u.into_iter().enumerate() {
            let index = (chart + i + k) * (self.n + 1) + j;
            let row = &self.pairs[index..index + 4];
            for c in 0..2 {
                sum[c] += weight
                    * (v[0] * row[0][c] + v[1] * row[1][c] + v[2] * row[2][c] + v[3] * row[3][c]);
            }
        }
        sum.map(|x| x * (a * a * a))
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
        let first = z * self.plane + y * self.line + x;
        for (k, wk) in wz.into_iter().enumerate() {
            for (j, wj) in wy.into_iter().enumerate() {
                let start = first + k * self.plane + j * self.line;
                let yz = wk * wj;
                let row = &mut self.grid[start..start + 4];
                for i in 0..4 {
                    let w = yz * wx[i];
                    for c in 0..3 {
                        row[i][c] += w * rgb[c];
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

/// # Safety
/// The caller reserves two (n+1)² complex charts, one RGB result, count
/// packed lamps, count RGB deposits, two grids of nx*ny*nz RGB cells and room for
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
    let outer = slice::from_raw_parts_mut(deposits.add(count + 2 * nx * ny * nz).cast(), capacity);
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
    lamps.sort_unstable_by(|a, b| a.left().total_cmp(&b.left()));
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
    for (i, lamp) in lamps.iter().enumerate() {
        let end = lamp.position[0] + lamp.radius;
        let [x, y, z] = lamp.position;
        for j in i + 1..count {
            let other = &lamps[j];
            if other.left() >= end {
                break;
            }
            let dx = x - other.position[0];
            let dy = y - other.position[1];
            let dz = z - other.position[2];
            let square = dx * dx + dy * dy + dz * dz;
            let limit = lamp.radius + other.radius;
            if square >= limit * limit {
                continue;
            }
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
                let p =
                    std::array::from_fn(|c| a.position[c] + t * (b.position[c] - a.position[c]));
                field.add(p, rgb);
            }
        }
    }
    for (lamp, rgb) in lamps.iter().zip(local) {
        field.add(lamp.position, *rgb);
    }
    result.cast::<Rgb>().write(power.map(|x| x.max(0.)));
    let used = field.used;
    let flat = grid.as_flattened_mut();
    let work = slice::from_raw_parts_mut(deposits.add(count + nx * ny * nz).cast(), flat.len());
    for stride in [3, 3 * nx, 3 * nx * ny] {
        for _ in 0..2 {
            heat(flat, work, stride);
            heat(work, flat, stride);
        }
    }
    used
}

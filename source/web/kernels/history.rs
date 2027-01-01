//! Delayed mass field, its centered gradient and the observed lens.
mod stencil;
use std::slice;
use stencil::Stencil;

type Grid = [f64; 4096];
type Vec3 = [f64; 3];
type Axes = [Grid; 3];

/// Deposit instantaneous density and retain the very same eight masses
/// for the delayed source. Both reductions follow the original bud order.
///
/// # Safety
/// The caller reserves 4096 + 16*n doubles. Density is followed by
/// 3*n coordinates, n masses, 8*n values and 8*n 32-bit cell indices.
#[no_mangle]
pub unsafe extern "C" fn deposit(base: *mut f64, n: usize, spacing: f64, inv_volume: f64) -> f64 {
    let input = base.add(4096);
    let density = slice::from_raw_parts_mut(base, 4096);
    let xyz = slice::from_raw_parts(input.cast::<Vec3>(), n);
    let masses = slice::from_raw_parts(input.add(3 * n), n);
    let values = slice::from_raw_parts_mut(input.add(4 * n).cast::<[f64; 8]>(), n);
    let indices = slice::from_raw_parts_mut(input.add(12 * n).cast::<[usize; 8]>(), n);
    density.fill(0.);
    let mut total = 0.;
    for b in 0..n {
        let m = masses[b];
        if m < 0. || !(m * inv_volume).is_finite() || !xyz[b].iter().all(|v| v.is_finite()) {
            return -1.;
        }
        let stencil = Stencil::new(xyz[b].map(|v| v / spacing + 7.5));
        total += m;
        indices[b] = stencil.indices;
        for k in 0..8 {
            let value = m * stencil.weights[k];
            values[b][k] = value;
            density[indices[b][k]] += value * inv_volume;
        }
    }
    total
}

#[repr(C)]
pub struct Frame {
    previous: *const Frame,
    count: usize,
    span: f64,
}

/// # Safety
/// JS supplies a density grid, total mass, n cumulative weights and a
/// (limit+1) by n response table, followed by a chain of frame headers.
/// Each header precedes space for 8n cell indices and 8n f64 masses.
#[no_mangle]
pub unsafe extern "C" fn history(
    base: *mut f64,
    n: usize,
    limit: usize,
    mut frame: *const Frame,
    volume: f64,
) -> usize {
    let density = slice::from_raw_parts_mut(base, 4096);
    let cumulative = slice::from_raw_parts_mut(base.add(4097), n);
    let responses = slice::from_raw_parts(base.add(4097 + n), n * (limit + 1));
    density.fill(0.);
    cumulative.fill(0.);
    let mut age = 0.;
    let mut used = 0;
    while let Some(entry) = frame.as_ref() {
        let first = frame.add(1).cast::<usize>();
        let indices = slice::from_raw_parts(first.cast::<[usize; 8]>(), entry.count);
        let values = slice::from_raw_parts(first.add(8 * n).cast::<[f64; 8]>(), entry.count);
        used += 1;
        age += entry.span;
        let k = (age as usize).min(limit);
        let fraction = if k == limit { 0. } else { age - k as f64 };
        let row = &responses[k * n..][..n];
        let high = &responses[(k + 1).min(limit) * n..][..n];
        for b in 0..n {
            let next = row[b] + fraction * (high[b] - row[b]);
            let weight = next - cumulative[b];
            cumulative[b] = next;
            if weight <= 0. || b >= entry.count {
                continue;
            }
            for j in 0..8 {
                density[indices[b][j]] += weight * values[b][j];
            }
        }
        if k == limit {
            break;
        }
        frame = entry.previous;
    }
    let mut total = 0.;
    for d in density {
        total += *d;
        *d /= volume;
    }
    base.add(4096).write(total);
    used
}

// Periodic centered gradient. Specializing each axis makes every stride
// and wrap mask constant without changing the sign or subtraction order.
#[no_mangle]
pub extern "C" fn gradient(input: &Grid, out: &mut Axes, scale: f64) {
    for (k, stride) in [1, 16, 256].into_iter().enumerate() {
        let mask = 15 * stride;
        for (i, value) in out[k].iter_mut().enumerate() {
            let lo = if i & mask == 0 { i + mask } else { i - stride };
            let hi = if i & mask == mask {
                i - mask
            } else {
                i + stride
            };
            *value = (input[lo] - input[hi]) * scale;
        }
    }
}

#[repr(C)]
pub struct Lens {
    camera: [f64; 16],
    acceleration: Axes,
    data: [[f32; 4]; 17 * 17 * 17],
}

fn exit(x: f64, n: f64, radius: f64) -> f64 {
    if n > 0. {
        (radius - x) / n
    } else if n < 0. {
        (-radius - x) / n
    } else {
        f64::INFINITY
    }
}

#[inline]
fn dot(a: Vec3, b: Vec3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

// Trace the same midpoint samples as the scalar Born integrator, retaining
// a shorter final step when a ray exits the observed box between grid faces.
#[no_mangle]
pub extern "C" fn lens(field: &mut Lens, ortho: bool, axis: f64, h: f64, r: f64, factor: f64) {
    let m = &field.camera;
    let forward = [m[8], m[9], m[10]];
    for (index, dest) in field.data.iter_mut().enumerate() {
        let p = [index % 17, (index / 17) % 17, index / 289].map(|k| k as f64 * h - r);
        let delta = std::array::from_fn(|k| m[12 + k] - p[k]);
        let d = if ortho {
            dot(delta, forward) * axis
        } else {
            dot(delta, delta).sqrt()
        };
        if d <= 0. {
            continue;
        }
        let n = if ortho {
            forward.map(|v| v * axis)
        } else {
            delta.map(|v| v / d)
        };
        let mut limit = d;
        for k in 0..3 {
            limit = limit.min(exit(p[k], n[k], r));
        }
        if limit <= 0. {
            continue;
        }
        let mut a = [0.; 3];
        let mut t = 0.;
        while t < limit {
            let step = h.min(limit - t);
            let mid = t + step / 2.;
            let point = std::array::from_fn(|k| (p[k] + n[k] * mid) / h + 7.5);
            let stencil = Stencil::new(point);
            let weight = step * mid;
            for k in 0..3 {
                a[k] += weight * stencil.sample(&field.acceleration[k]);
            }
            t += h;
        }
        let along = dot(a, n);
        for k in 0..3 {
            dest[k] = (factor * (a[k] - n[k] * along)) as f32;
        }
    }
}

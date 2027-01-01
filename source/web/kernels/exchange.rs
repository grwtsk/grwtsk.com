//! Undriven MAC-grid coupling. The pressure solve runs after all particles
//! have seen the same velocity field. The timestep is bounded by the largest
//! face load, including the proper volume and lapse of each contribution.
mod stencil;
use std::{mem::size_of, slice};
use stencil::Stencil;

type Axis = [f64; 4096];
type Grid = [Axis; 3];
type Vector = [f64; 3];

#[repr(C)]
pub struct Fields {
    velocity: Grid,
    volume: Grid,
    potential: Axis,
    acceleration: Grid,
    reaction: Grid,
    dissipated: f64,
    drag_time: f64,
}

// Only the transposed scatter stencil survives the timestep reduction.
// Gather from each face once while its stencil is hot.
struct Sample {
    fluid: Vector,
    gravity: Vector,
    face: [[u16; 8]; 3],
    scatter: [[f64; 8]; 3],
}

const _: () = assert!(size_of::<Sample>() == 288 && size_of::<Fields>() == (13 * 4096 + 2) * 8);

// Cayley transport on the same frozen conformal slice as the fluid.
#[inline]
fn transport(v: &mut Vector, g: Vector, travel: f64, beta: f64, c2: f64) {
    let [x, y, z] = *v;
    let k = travel / (2. * (beta * beta) * c2);
    let a = k * (y * g[2] - z * g[1]);
    let b = k * (z * g[0] - x * g[2]);
    let c = k * (x * g[1] - y * g[0]);
    let r2 = a * a + b * b + c * c;
    let scale = 2. / (1. + r2);
    v[0] += scale * (b * z - c * y - r2 * x);
    v[1] += scale * (c * x - a * z - r2 * y);
    v[2] += scale * (a * y - b * x - r2 * z);
}

/// # Safety
/// The JS wrapper passes the node velocities separately. The particle block
/// holds two sets of xyz, four scalar arrays, samples and node indices in
/// capacity-sized ranges, with count <= capacity and no overlapping buffers.
#[no_mangle]
pub unsafe extern "C" fn react(
    grid: &mut Fields,
    velocities: *mut Vector,
    nodes: usize,
    data: *mut f64,
    capacity: usize,
    count: usize,
    dt: f64,
    spacing: f64,
    inv_mass: f64,
    reference_mass: f64,
    displaced_mass: f64,
    c2: f64,
    metric: bool,
    curved: bool,
) -> f64 {
    let velocity = slice::from_raw_parts_mut(velocities, nodes);
    let centers = slice::from_raw_parts(data.cast::<Vector>(), count);
    let pull = slice::from_raw_parts(data.add(3 * capacity).cast::<Vector>(), count);
    let volume = slice::from_raw_parts(data.add(6 * capacity), count);
    let drag = slice::from_raw_parts(data.add(7 * capacity), count);
    let lapse = slice::from_raw_parts_mut(data.add(8 * capacity), count);
    let stretch = slice::from_raw_parts_mut(data.add(9 * capacity), count);
    let scratch = data.add(10 * capacity).cast::<Sample>();
    let samples = slice::from_raw_parts_mut(scratch, count);
    let buds = slice::from_raw_parts(scratch.add(capacity).cast::<usize>(), count);
    let inv_c2 = 1. / c2;
    let mut peak = 0.;
    // Reuse the load grid for the reaction after reducing the timestep.
    grid.reaction.as_flattened_mut().fill(0.);
    for i in 0..count {
        let p = centers[i].map(|x| x / spacing + 7.5);
        let sample = &mut samples[i];
        if metric {
            let center = Stencil::new(p);
            let twice = 2. * (center.sample(&grid.potential) * inv_c2);
            if !(twice > -1. && twice < 1.) {
                return f64::NAN;
            }
            lapse[i] = (1. + twice).sqrt();
            stretch[i] = (1. - twice).sqrt();
            sample.gravity = std::array::from_fn(|k| center.sample(&grid.acceleration[k]));
        }
        let coefficient = lapse[i] * drag[i];
        for k in 0..3 {
            let mut q = p;
            q[k] += 0.5;
            let stencil = Stencil::new(q);
            let mut value = 0.;
            for m in 0..8 {
                let face = stencil.indices[m];
                let w = stencil.weights[m];
                value += w * grid.velocity[k][face];
                let scatter = if curved { w / grid.volume[k][face] } else { w };
                sample.face[k][m] = face as u16;
                sample.scatter[k][m] = scatter;
                let load = &mut grid.reaction[k][face];
                *load += coefficient * scatter * inv_mass;
                if *load > peak {
                    peak = *load;
                }
            }
            sample.fluid[k] = value;
        }
    }
    let h = dt.min(1. / peak);
    grid.reaction.as_flattened_mut().fill(0.);
    for i in 0..count {
        let sample = &samples[i];
        let v = &mut velocity[buds[i]];
        let proper = h * lapse[i];
        if metric {
            transport(v, sample.gravity, proper / stretch[i], stretch[i], c2);
        }
        let mass = reference_mass * volume[i];
        let load = (mass - displaced_mass * volume[i]) / (lapse[i] * drag[i]);
        let duration = proper * drag[i];
        let fraction = duration / (mass + duration);
        for k in 0..3 {
            let u = sample.fluid[k] + load * pull[i][k];
            v[k] += fraction * (u - v[k]);
        }
        // Measure slip against the original sample, before pressure.
        let [x, y, z] = std::array::from_fn(|k| sample.fluid[k] - v[k]);
        grid.dissipated += duration * (x * x + y * y + z * z);
        grid.drag_time += duration;
        for k in 0..3 {
            let change = -(duration * (sample.fluid[k] - v[k])) * inv_mass;
            for m in 0..8 {
                let face = sample.face[k][m] as usize;
                grid.reaction[k][face] += sample.scatter[k][m] * change;
            }
        }
    }
    h
}

/// Drift only after contact resolution has exchanged the central impulses.
///
/// # Safety
/// The first two disjoint vectors have nodes entries each. All other
/// arrays use the active prefix of count entries of the particle block.
#[no_mangle]
pub unsafe extern "C" fn drift(
    offsets: *mut Vector,
    velocities: *const Vector,
    nodes: usize,
    indices: *const usize,
    alpha: *const f64,
    beta: *const f64,
    count: usize,
    h: f64,
) {
    let positions = slice::from_raw_parts_mut(offsets, nodes);
    let velocity = slice::from_raw_parts(velocities, nodes);
    let buds = slice::from_raw_parts(indices, count);
    let lapse = slice::from_raw_parts(alpha, count);
    let stretch = slice::from_raw_parts(beta, count);
    for i in 0..count {
        let j = buds[i];
        let travel = h * lapse[i] / stretch[i];
        for k in 0..3 {
            positions[j][k] += travel * velocity[j][k];
        }
    }
}

/// Interior branch positions obey the same tree elimination as curves.js.
/// The root and tip offsets are boundary data and remain untouched.
///
/// # Safety
/// All three arrays have nodes entries each and do not overlap.
#[no_mangle]
pub unsafe extern "C" fn junctions(
    offsets: *mut Vector,
    inverse: *const f64,
    parent: *const usize,
    nodes: usize,
    roots: usize,
) {
    let positions = slice::from_raw_parts_mut(offsets, nodes);
    let inverse = slice::from_raw_parts(inverse, nodes);
    let parent = slice::from_raw_parts(parent, nodes);
    for i in roots..nodes {
        if inverse[i] != 0. {
            positions[i] = [0.; 3];
        }
    }
    for i in (roots..nodes).rev() {
        let j = parent[i];
        if j >= roots {
            let ratio = if inverse[i] == 0. { 1. } else { inverse[i] };
            for k in 0..3 {
                positions[j][k] += ratio * positions[i][k];
            }
        }
    }
    for i in roots..nodes {
        if inverse[i] != 0. {
            let j = parent[i];
            for k in 0..3 {
                positions[i][k] = inverse[i] * (positions[i][k] + positions[j][k]);
            }
        }
    }
}

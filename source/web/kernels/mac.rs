//! Face transport, metric diffusion and projection for an unforced grid.
//! Keep sums, pair updates and pressure iterations in scalar solver order.
use super::{face_sample, solve, Grid, Solver, N, PLANE, SIZE};

type Faces = [Grid; 3];

// One instance owns the entire grid. Only the new spacetime potential and
// impulses cross the Wasm boundary during a step. See mac-grid.js.
#[repr(C)]
pub struct Fluid {
    solver: Solver,
    velocity: Faces,
    advected: Faces,
    metric: Grid,
    pressure: Grid,
    volume: Faces,
    output: [f64; 4],
    beta: Faces,
    rate: Faces,
    flux: Faces,
    conductance: Faces,
    scale: f64,
    bound: f64,
}

const _: () = assert!(std::mem::size_of::<Fluid>() == 8 * (26 * SIZE + PLANE + 6));

// One nibble per axis in a flat 16³ lattice. Wrap only the selected axis.
#[inline]
fn shift(i: usize, axis: usize, amount: usize) -> usize {
    let bits = axis * 4;
    let mask = 15 << bits;
    (i & !mask) | ((i + (amount << bits)) & mask)
}
#[inline]
fn next(i: usize, axis: usize) -> usize {
    shift(i, axis, 1)
}
#[inline]
fn prev(i: usize, axis: usize) -> usize {
    shift(i, axis, 15)
}

#[no_mangle]
pub extern "C" fn sample(f: &mut Fluid, h: f64, x: f64, y: f64, z: f64) {
    f.output[1..].copy_from_slice(&face_sample::sample(&f.velocity, [x, y, z], h));
}

// Freeze proper volume and the paired coefficients of D H and A G at
// each shared face. Reuse them through every subsequent drag projection.
#[no_mangle]
pub extern "C" fn freeze(f: &mut Fluid, c2: f64) -> i32 {
    let mut flat = true;
    for &value in &f.metric {
        if !(value.abs() < c2 / 2.) {
            return -1;
        }
        if value != 0. {
            flat = false;
        }
    }
    if flat {
        return 0;
    }
    let inv_c2 = 1. / c2;
    let (mut low, mut high) = (f64::INFINITY, 0_f64);
    let (mut min, mut max, mut conductance) = (f64::INFINITY, 0_f64, 0_f64);
    for k in 0..3 {
        for i in 0..SIZE {
            let twice = (f.metric[i] + f.metric[prev(i, k)]) * inv_c2;
            let b = (1. - twice).sqrt();
            let a = ((1. + twice) / (1. - twice)).sqrt();
            let volume = (1. - twice) * b;
            let flux = volume * a;
            f.beta[k][i] = b;
            f.volume[k][i] = volume;
            f.rate[k][i] = a;
            f.flux[k][i] = flux;
            f.conductance[k][i] = a * (b * b);
            let coefficient = flux * a;
            if coefficient < low {
                low = coefficient;
            }
            if coefficient > high {
                high = coefficient;
            }
            if b < min {
                min = b;
            }
            if b > max {
                max = b;
            }
            if f.conductance[k][i] > conductance {
                conductance = f.conductance[k][i];
            }
        }
    }
    f.scale = 2. / (low + high);
    let g = 2. * slope(max, min);
    f.bound = (2. + 2. * g) * (6. + 4. * g) * conductance / min.powi(3);
    1
}

// Specialize each face direction so the transverse pair indices are
// constant strides. The direction of the backtrace remains fully 3D.
fn transport<const K: usize>(f: &mut Fluid, dt: f64, h: f64, inv_c2: f64, curved: bool) {
    let inv_length = inv_c2 / h;
    let p = &f.metric;
    for i in 0..SIZE {
        let j = prev(i, K);
        let component = |axis| {
            let v: &Grid = &f.velocity[axis];
            if axis == K {
                v[i]
            } else {
                (v[i] + v[j] + v[next(i, axis)] + v[next(j, axis)]) / 4.
            }
        };
        let u = [component(0), component(1), component(2)];
        let (mut local, mut bend) = (dt, 0.);
        if curved {
            local *= f.rate[K][i];
            let gradient = |axis| {
                if axis == K {
                    (p[i] - p[j]) * inv_length
                } else {
                    ((p[next(i, axis)] - p[prev(i, axis)]) + (p[next(j, axis)] - p[prev(j, axis)]))
                        * (inv_length / 4.)
                }
            };
            let g = [gradient(0), gradient(1), gradient(2)];
            let along = u[0] * g[0] + u[1] * g[1] + u[2] * g[2];
            let speed2 = u[0] * u[0] + u[1] * u[1] + u[2] * u[2];
            let beta2 = 1. - (p[i] + p[j]) * inv_c2;
            bend = (u[K] * along - speed2 * g[K]) / beta2;
        }
        let d = local / h;
        f.advected[K][i] = face_sample::interpolate(
            &f.velocity[K],
            (i % N) as f64 - d * u[0],
            (i / N % N) as f64 - d * u[1],
            (i / PLANE) as f64 - d * u[2],
        ) + local * bend;
    }
}

#[inline]
fn slope(hi: f64, lo: f64) -> f64 {
    (hi - lo) / (hi + lo)
}

// Apply -Kᵀ C K in the same order as viscosity.js. At normal faces the
// connection along the component cancels. At edges both averages scatter.
fn viscous_flux(f: &mut Fluid) {
    let out = &mut f.velocity;
    for row in out.iter_mut() {
        row.fill(0.);
    }
    for a in 0..3 {
        let (x, y) = ((a + 1) % 3, (a + 2) % 3);
        let v = &f.advected;
        let beta = &f.beta;
        let c = &f.conductance[a];
        for i in 0..SIZE {
            let (j, p, q) = (next(i, a), next(i, x), next(i, y));
            let gx = slope(beta[x][p], beta[x][i]);
            let gy = slope(beta[y][q], beta[y][i]);
            let d = v[a][j] - v[a][i] + gx * (v[x][p] + v[x][i]) + gy * (v[y][q] + v[y][i]);
            let flux = 0.5 * (c[i] + c[j]) * d;
            out[a][i] += flux;
            out[a][j] -= flux;
            out[x][i] -= gx * flux;
            out[x][p] -= gx * flux;
            out[y][i] -= gy * flux;
            out[y][q] -= gy * flux;
        }
        for b in 0..3 {
            if b == a {
                continue;
            }
            for i in 0..SIZE {
                let j = next(i, b);
                let p = prev(j, a);
                let g = slope(beta[b][j], beta[b][p]);
                let d = v[a][j] - v[a][i] - g * (v[b][j] + v[b][p]);
                let flux = 0.5 * (c[i] + c[j]) * d;
                out[a][i] += flux;
                out[a][j] -= flux;
                out[b][j] += g * flux;
                out[b][p] += g * flux;
            }
        }
    }
}

#[no_mangle]
pub extern "C" fn evolve(
    f: &mut Fluid,
    dt: f64,
    h: f64,
    inv_c2: f64,
    viscosity: f64,
    curved: bool,
) -> bool {
    transport::<0>(f, dt, h, inv_c2, curved);
    transport::<1>(f, dt, h, inv_c2, curved);
    transport::<2>(f, dt, h, inv_c2, curved);
    let coefficient = viscosity * dt / (h * h);
    if !curved {
        for k in 0..3 {
            let v = &f.advected[k];
            for i in 0..SIZE {
                f.velocity[k][i] = v[i]
                    + coefficient
                        * (v[prev(i, 0)]
                            + v[next(i, 0)]
                            + v[prev(i, 1)]
                            + v[next(i, 1)]
                            + v[prev(i, 2)]
                            + v[next(i, 2)]
                            - 6. * v[i]);
            }
        }
        return true;
    }
    let steps = (coefficient * f.bound / 2.).ceil().max(1.);
    if steps > 256. {
        return false;
    }
    let scale = coefficient / steps;
    for pass in 0..steps as usize {
        if pass != 0 {
            f.advected.copy_from_slice(&f.velocity);
        }
        viscous_flux(f);
        for k in 0..3 {
            for i in 0..SIZE {
                f.velocity[k][i] = f.advected[k][i] + scale * f.velocity[k][i] / f.volume[k][i];
            }
        }
    }
    true
}

#[no_mangle]
pub extern "C" fn residual(f: &mut Fluid, h: f64, curved: bool) -> f64 {
    let [u, v, w] = &f.velocity;
    let [x, y, z] = &f.flux;
    let mut norm = 0.;
    for i in 0..SIZE {
        let (p, q, r) = (next(i, 0), next(i, 1), next(i, 2));
        let value = if curved {
            x[p] * u[p] - x[i] * u[i] + y[q] * v[q] - y[i] * v[i] + z[r] * w[r] - z[i] * w[i]
        } else {
            u[p] - u[i] + v[q] - v[i] + w[r] - w[i]
        } / h;
        f.solver.values[i] = value;
        if value.abs() > norm {
            norm = value.abs();
        }
    }
    norm
}

// The drag batch reuses the disposable advection buffer for grid impulses.
// Implicit pressure correction uses the same frozen face coefficients and
// convergence criterion for both transport and each reaction substep.
#[no_mangle]
pub extern "C" fn project(f: &mut Fluid, h: f64, curved: bool, commit: bool) -> f64 {
    if commit {
        for k in 0..3 {
            for i in 0..SIZE {
                f.velocity[k][i] += f.advected[k][i];
            }
        }
    }
    f.output[0] = residual(f, h, curved);
    f.pressure.fill(0.);
    for _ in 0..64 {
        solve(&mut f.solver);
        let mut speed = 0.;
        let correction = &f.solver.values;
        if curved {
            for i in 0..SIZE {
                f.pressure[i] += f.scale * correction[i];
            }
        } else {
            f.pressure.copy_from_slice(correction);
        }
        for k in 0..3 {
            for i in 0..SIZE {
                let gradient = correction[i] - correction[prev(i, k)];
                let delta = if curved {
                    f.scale * f.rate[k][i] * gradient
                } else {
                    gradient
                };
                f.velocity[k][i] -= delta / h;
                let v = f.velocity[k][i].abs();
                if v > speed {
                    speed = v;
                }
            }
        }
        if !curved || residual(f, h, true) <= 16. * f64::EPSILON * (1. + speed) / h {
            return speed;
        }
    }
    -1.
}

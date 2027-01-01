//! Periodic MAC grid for the production 16³ free flow. Pressure and
//! filtered gravity use the same basis and multipliers as the JS fallback.
mod face_sample;
mod mac;
use std::arch::wasm32::{f64x2, f64x2_add, f64x2_extract_lane, f64x2_mul, f64x2_splat};

const N: usize = 16;
const PLANE: usize = N * N;
const SIZE: usize = PLANE * N;
type Grid = [f64; SIZE];

// Mirrors the contiguous f64 workspace in poisson.js, private to one solve.
#[repr(C)]
pub struct Solver {
    values: Grid,
    inverse: Grid,
    basis: [[f64; N]; N],
    work: Grid,
}

#[no_mangle]
pub extern "C" fn solve(s: &mut Solver) {
    transform(&s.basis, &s.values, &mut s.work);
    transform(&s.basis, &s.work, &mut s.values);
    transform(&s.basis, &s.values, &mut s.work);
    for i in 0..SIZE {
        s.work[i] *= s.inverse[i];
    }
    transform(&s.basis, &s.work, &mut s.values);
    transform(&s.basis, &s.values, &mut s.work);
    transform(&s.basis, &s.work, &mut s.values);
}

// Accumulate pairs of independent modes. The Hartley basis is symmetric
// (j*k mod N), so contiguous loads from basis[j] supply both coefficients.
// Keeping the j loop in scalar order preserves the original rounding.
fn transform(basis: &[[f64; N]; N], src: &Grid, dst: &mut Grid) {
    for row in 0..PLANE {
        let mut sums = [f64x2_splat(0.0); N / 2];
        for j in 0..N {
            let value = f64x2_splat(src[row * N + j]);
            for k in 0..N / 2 {
                let pair = f64x2(basis[j][2 * k], basis[j][2 * k + 1]);
                sums[k] = f64x2_add(sums[k], f64x2_mul(pair, value));
            }
        }
        for k in 0..N / 2 {
            dst[2 * k * PLANE + row] = f64x2_extract_lane::<0>(sums[k]);
            dst[(2 * k + 1) * PLANE + row] = f64x2_extract_lane::<1>(sums[k]);
        }
    }
}

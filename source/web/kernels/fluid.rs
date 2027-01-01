//! Production 16³ periodic Poisson inverse. Keep the basis and filtered
//! multipliers supplied by JS to share the same pressure and gravity modes.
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

// Pack independent rows in the two SIMD lanes. Vectorizing across rows,
// instead of reducing a dot product horizontally, preserves the exact
// addition order (and rounding) of the scalar transform on each axis.
fn transform(basis: &[[f64; N]; N], src: &Grid, dst: &mut Grid) {
    for row in (0..PLANE).step_by(2) {
        let mut pairs = [f64x2_splat(0.0); N];
        for j in 0..N {
            pairs[j] = f64x2(src[row * N + j], src[(row + 1) * N + j]);
        }
        for k in 0..N {
            let mut sum = f64x2_splat(0.0);
            for j in 0..N {
                sum = f64x2_add(sum, f64x2_mul(f64x2_splat(basis[k][j]), pairs[j]));
            }
            dst[k * PLANE + row] = f64x2_extract_lane::<0>(sum);
            dst[k * PLANE + row + 1] = f64x2_extract_lane::<1>(sum);
        }
    }
}

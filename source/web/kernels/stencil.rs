//! Periodic trilinear stencil on the production grid. Preserve the
//! corner order of the scalar cloud-in-cell deposit and sampling loops.
pub struct Stencil {
    pub indices: [usize; 8],
    pub weights: [f64; 8],
}

impl Stencil {
    #[inline]
    pub fn new(position: [f64; 3]) -> Self {
        let cell = position.map(f64::floor);
        // A ray in the box only needs the low four bits. Keep the full
        // periodic reduction for particles beyond signed integer range.
        let [i, j, k] = cell.map(|q| {
            if q.abs() <= i32::MAX as f64 {
                (q as i32 as usize) & 15
            } else {
                (q - 16. * (q / 16.).floor()) as usize
            }
        });
        let [x, y, z] = std::array::from_fn(|n| position[n] - cell[n]);
        let a = [i, (i + 1) & 15];
        let b = [j * 16, ((j + 1) & 15) * 16];
        let c = [k * 256, ((k + 1) & 15) * 256];
        let xy = [(1. - x) * (1. - y), x * (1. - y), (1. - x) * y, x * y];
        Self {
            indices: std::array::from_fn(|m| a[m & 1] + b[(m >> 1) & 1] + c[m >> 2]),
            weights: std::array::from_fn(|m| xy[m & 3] * if m < 4 { 1. - z } else { z }),
        }
    }

    #[inline]
    pub fn sample(&self, values: &[f64; 4096]) -> f64 {
        let mut sum = 0.;
        for m in 0..8 {
            sum += self.weights[m] * values[self.indices[m]];
        }
        sum
    }
}

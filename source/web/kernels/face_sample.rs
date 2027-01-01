//! Periodic sampling shared by the MAC solver and the root sphere.
//! Values live on the low face of the cell along their component axis.

#[inline]
fn wrap(i: f64) -> usize {
    // Reduce before casting so even distant escapees retain their phase.
    (i - 16. * (i / 16.).floor()) as usize & 15
}

#[inline]
pub fn interpolate(a: &[f64; 4096], x: f64, y: f64, z: f64) -> f64 {
    let (i, j, k) = (x.floor(), y.floor(), z.floor());
    let (fx, fy, fz) = (x - i, y - j, z - k);
    let (i, j, k) = (wrap(i), wrap(j), wrap(k));
    let row = |y: usize, z: usize| {
        let offset = (z * 16 + y) * 16;
        let lo = a[offset + i];
        lo + fx * (a[offset + ((i + 1) & 15)] - lo)
    };
    let (yj, zk) = ((j + 1) & 15, (k + 1) & 15);
    let (p, q, r, s) = (row(j, k), row(yj, k), row(j, zk), row(yj, zk));
    (1. - fz) * (p + fy * (q - p)) + fz * (r + fy * (s - r))
}

#[inline]
pub fn sample(fields: &[[f64; 4096]; 3], point: [f64; 3], h: f64) -> [f64; 3] {
    let [x, y, z] = point.map(|p| p / h + 7.5);
    [
        interpolate(&fields[0], x + 0.5, y, z),
        interpolate(&fields[1], x, y + 0.5, z),
        interpolate(&fields[2], x, y, z + 0.5),
    ]
}

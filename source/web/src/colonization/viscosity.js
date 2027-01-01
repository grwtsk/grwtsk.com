// On the conformal slice β²I, components in a local orthonormal frame obey
// (∇_b v)_a = ∂_b v_a + δ_ab (v·∂ log β) − v_b ∂_a log β.
// Use dimensionless differences K ≈ h∇, centered between staggered faces.
// The same two faces supply each average and the slope of log β there.
const halfSlope = (hi, lo) => (hi - lo) / (hi + lo);

// Accumulate −Kᵀ C K v with C = αβ, the lapse times area over distance.
// Scatter with the transpose of every difference AND every average.
function viscousFlux(v, out, { beta, rate }, prev, next) {
  for (const axis of out) axis.fill(0);
  for (let a = 0; a < 3; a++) {
    const x = (a + 1) % 3, y = (a + 2) % 3;
    const va = v[a], vx = v[x], vy = v[y];
    const da = out[a], dx = out[x], dy = out[y];
    const ba = beta[a], bx = beta[x], by = beta[y], r = rate[a];
    const high = next[a], highX = next[x], highY = next[y];
    // Normal derivatives live at cell centers. The connection terms
    // along a cancel, leaving just the two transverse components.
    for (let i = 0; i < va.length; i++) {
      const j = high[i], p = highX[i], q = highY[i];
      const gx = halfSlope(bx[p], bx[i]), gy = halfSlope(by[q], by[i]);
      const d = va[j] - va[i] + gx * (vx[p] + vx[i]) + gy * (vy[q] + vy[i]);
      const f = 0.5 * (r[i] * ba[i] ** 2 + r[j] * ba[j] ** 2) * d;
      da[i] += f;
      da[j] -= f;
      dx[i] -= gx * f;
      dx[p] -= gx * f;
      dy[i] -= gy * f;
      dy[q] -= gy * f;
    }
    // At a grid edge the two b-faces straddle the same point along a.
    for (let b = 0; b < 3; b++) {
      if (b === a) continue;
      const vb = v[b], db = out[b], bb = beta[b], forward = next[b], low = prev[a];
      for (let i = 0; i < va.length; i++) {
        const j = forward[i], p = low[j];
        const g = halfSlope(bb[j], bb[p]);
        const d = va[j] - va[i] - g * (vb[j] + vb[p]);
        const f = 0.5 * (r[i] * ba[i] ** 2 + r[j] * ba[j] ** 2) * d;
        da[i] += f;
        da[j] -= f;
        db[j] += g * f;
        db[p] += g * f;
      }
    }
  }
}

// v is the disposable advection buffer. The coefficient is ν Δt / h².
export function diffuseMetric(v, out, coefficient, geometry, prev, next) {
  const { beta, rate, volume } = geometry;
  let min = Infinity, max = 0, conductance = 0;
  for (let a = 0; a < 3; a++) {
    const b = beta[a], r = rate[a];
    for (let i = 0; i < b.length; i++) {
      min = Math.min(min, b[i]);
      max = Math.max(max, b[i]);
      conductance = Math.max(conductance, r[i] * b[i] ** 2);
    }
  }
  // K has absolute row sums ≤ 2+2g and column sums ≤ 6+4g. Bound
  // M⁻¹/² Kᵀ C K M⁻¹/² in the proper-volume norm M=β³. Keeping
  // the largest scaled eigenvalue ≤ 2 prevents growth of kinetic energy.
  const g = 2 * halfSlope(max, min);
  const bound = (2 + 2 * g) * (6 + 4 * g) * conductance / min ** 3;
  const steps = Math.max(1, Math.ceil(coefficient * bound / 2));
  if (!(steps <= 256)) throw new RangeError('Metric exceeds weak-field viscosity limit');
  const scale = coefficient / steps;
  for (let s = 0; s < steps; s++) {
    if (s) for (let a = 0; a < 3; a++) v[a].set(out[a]);
    viscousFlux(v, out, geometry, prev, next);
    for (let a = 0; a < 3; a++) {
      const src = v[a], dst = out[a], mass = volume[a];
      for (let i = 0; i < dst.length; i++) dst[i] = src[i] + scale * dst[i] / mass[i];
    }
  }
}

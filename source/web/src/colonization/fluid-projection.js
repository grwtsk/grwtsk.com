import { lightSpeed } from './dynamics.js';

// A frozen spatial slice has proper volume β³ dx³. Local velocity W
// transports coordinates at A W, A = α/β. The conservative face flux
// is therefore H W, H = β³ A. Evaluate every coefficient at the same
// face midpoint so that A G and -D H are adjoints in the β³ inner product.
export function metricGrid(h, prev, next, mid, axialSpeed, solve) {
  const n = mid.length, size = n ** 3, invC2 = 1 / lightSpeed ** 2;
  const vectors = () => Array.from({ length: 3 }, () => new Float64Array(size));
  const beta = vectors(), volume = vectors(), rate = vectors(), flux = vectors();
  const correction = new Float64Array(size);
  const [xp, yp, zp] = next;
  const backgroundSpeed = mid.reduce((v, x) => Math.max(v, Math.abs(x)), Math.abs(axialSpeed));
  let scale;

  function freeze(values) {
    if (values.length !== size) throw new RangeError('Mismatched fluid and metric grids');
    let flat = true;
    for (let i = 0; i < size; i++) {
      if (!(Math.abs(values[i]) < lightSpeed ** 2 / 2)) throw new RangeError('Invalid fluid metric signature');
      if (values[i] !== 0) flat = false;
    }
    if (flat) return null;
    let min = Infinity, max = 0;
    for (let k = 0; k < 3; k++) {
      for (let i = 0; i < size; i++) {
        const twice = (values[i] + values[prev[k][i]]) * invC2;
        const b = Math.sqrt(1 - twice), a = Math.sqrt((1 + twice) / (1 - twice));
        beta[k][i] = b;
        volume[k][i] = (1 - twice) * b;
        rate[k][i] = a;
        flux[k][i] = volume[k][i] * a;
        const conductivity = flux[k][i] * a;
        min = Math.min(min, conductivity);
        max = Math.max(max, conductivity);
      }
    }
    scale = 2 / (min + max);
    return grid;
  }

  // The prescribed helix cancels in a flat divergence, but can carry
  // net flux across a cell whose opposite faces have unequal H.
  function residual(velocity, gate) {
    const [u, v, w] = velocity, [x, y, z] = flux, uz = gate * axialSpeed;
    let norm = 0;
    for (let i = 0; i < size; i++) {
      const ux = -gate * mid[Math.floor(i / n) % n], uy = gate * mid[i % n];
      correction[i] = (x[xp[i]] * (u[xp[i]] + ux) - x[i] * (u[i] + ux) +
        y[yp[i]] * (v[yp[i]] + uy) - y[i] * (v[i] + uy) +
        z[zp[i]] * (w[zp[i]] + uz) - z[i] * (w[i] + uz)) / h;
      norm = Math.max(norm, Math.abs(correction[i]));
    }
    return norm;
  }

  // Solve D(H A G q) = D(H W*) on the periodic zero-mean subspace.
  // Each correction reuses the flat Poisson inverse. Scaling by the
  // midpoint of the conductivity range gives contraction bounded by
  // (max-min)/(max+min) in gradient norm, small in a weak field.
  function project(velocity, gate, potential) {
    const before = residual(velocity, gate);
    potential.fill(0);
    for (let pass = 0; pass < 64; pass++) {
      solve(correction);
      for (let i = 0; i < size; i++) potential[i] += scale * correction[i];
      let speed = 0;
      for (let k = 0; k < 3; k++) {
        const v = velocity[k], a = rate[k], low = prev[k];
        for (let i = 0; i < size; i++) {
          v[i] -= scale * a[i] * (correction[i] - correction[low[i]]) / h;
          speed = Math.max(speed, Math.abs(v[i]));
        }
      }
      const tolerance = 16 * Number.EPSILON * (1 + speed + gate * backgroundSpeed) / h;
      if (residual(velocity, gate) <= tolerance) return { before, speed };
    }
    throw new RangeError('Fluid metric pressure projection did not converge');
  }

  const grid = { beta, volume, rate, flux, freeze, project, residual };
  return grid;
}

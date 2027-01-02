import { unitEnergy } from './light-volume.js';
import { diffusionSampler } from './diffusion-sampler.js';

// Use the complete resting tree to set the diffusion scale. Scott's
// bandwidth in three dimensions is σ_axis * N_eff^(-1/7). Weight each
// bud by its volume-integrated white power. The widest coherence support
// bounds the width from below, keeping the field broader than any bud.
function calibration(emitters, xyz) {
  let mass = 0, mass2 = 0, x = 0, y = 0, z = 0, variance = 0, widest = 0;
  const rest = [];
  for (let i = 0; i < emitters.length; i++) {
    const source = emitters[i];
    if (!(source?.radius > 0)) continue;
    const width = 2 * source.radius;
    const weight = (source.steady ?? source.power) * width ** 3;
    if (!(weight > 0)) continue;
    const p = source.origin ?? xyz.subarray(3 * i, 3 * i + 3);
    widest = Math.max(widest, width);
    mass += weight;
    mass2 += weight * weight;
    x += weight * p[0];
    y += weight * p[1];
    z += weight * p[2];
    rest.push({ p, weight });
  }
  if (!mass) return;
  x /= mass;
  y /= mass;
  z /= mass;
  for (const { p, weight } of rest)
    variance += weight * ((p[0] - x) ** 2 + (p[1] - y) ** 2 + (p[2] - z) ** 2);
  const spread = Math.sqrt(variance / (3 * mass));
  const sigma = Math.max(widest, spread * (mass2 / (mass * mass)) ** (1 / 7));
  return { rest, sigma };
}

// Positive cubic B-spline weights form a partition of unity. Applying the
// same basis to deposition and evaluation avoids jumps across voxel faces.
function basis(w, t) {
  const u = 1 - t, u2 = u * u, t2 = t * t;
  w[0] = u2 * u / 6;
  w[1] = (4 + t2 * (3 * t - 6)) / 6;
  w[2] = (4 + u2 * (3 * u - 6)) / 6;
  w[3] = t2 * t / 6;
}

// Each 1D heat step adds 1/3 cell² variance. The two cubic basis
// operations contribute 1/3 each. Four steps per axis give 2 cell²
// total, so the world-space lattice pitch is σ / √2.
const steps = 4, pad = steps + 2;
// Never allocate a box spanning an unbounded escape trajectory. Outside
// the dense grid, diffuse each contribution separately. Convolving the
// four spline weights with four [1,4,1]/6 passes gives 12 taps per axis.
// Linearity lets us sum the signed results at the receiver before clamping.
const half = 23, reach = steps + 3;
const block = (x, y, z) => (x * 65536 + y) * 65536 + z;
function spread(t) {
  const weights = new Float64Array(4 + 2 * steps);
  basis(weights, t);
  for (let n = 4; n < weights.length; n += 2)
    for (let i = n + 1; i >= 0; i--)
      weights[i] = ((i > 1 ? weights[i - 2] : 0) + (i ? 4 * weights[i - 1] : 0) + weights[i]) / 6;
  return weights;
}
function gather(w, u, d) {
  let sum = 0;
  for (let j = Math.max(0, -d); j < 4 && j + d < u.length; j++) sum += w[j] * u[j + d];
  return sum;
}

export function diffuseField(emitters, xyz) {
  const setup = calibration(emitters, xyz);
  if (!setup) return;
  const { rest, sigma } = setup;
  const scale = Math.SQRT2 / sigma;
  const wx = new Float64Array(4), wy = new Float64Array(4), wz = new Float64Array(4);
  const rgb = new Float64Array(3);
  const outer = new Map();
  const deposits = [], prepare = diffusionSampler();
  let indexed = 0;
  // The closest exterior deposit can reach seven cells into the box.
  const interior = Math.fround((half - pad - reach - 0.01) / scale);
  let grid, work, ox, oy, oz, nx, ny, nz, line, plane, size, reference = 1;

  function begin(lamps, count) {
    outer.clear();
    indexed = deposits.length = 0;
    if (!count) { size = 0; return; }
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < count; i++) {
      const p = lamps[i].position;
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      z0 = Math.min(z0, p.z);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
      z1 = Math.max(z1, p.z);
    }
    // Anchor to the world lattice. Moving bounds only change storage,
    // never the phase or position of the interpolation cells.
    ox = Math.floor(x0 * scale) - pad;
    oy = Math.floor(y0 * scale) - pad;
    oz = Math.floor(z0 * scale) - pad;
    nx = Math.floor(x1 * scale) - ox + pad + 2;
    ny = Math.floor(y1 * scale) - oy + pad + 2;
    nz = Math.floor(z1 * scale) - oz + pad + 2;
    if (Math.max(nx, ny, nz) > 2 * half + 1) {
      ox = oy = oz = -half;
      nx = ny = nz = 2 * half + 1;
    }
    // Interleaved linear RGB shares one set of spline weights and the
    // same heat operator. Every stride advances by a whole number of cells.
    line = 3 * nx;
    plane = line * ny;
    size = plane * nz;
    if (!grid || grid.length < size) {
      grid = new Float64Array(Math.max(size, 2 * (grid?.length ?? 0)));
      work = new Float64Array(grid.length);
    } else grid.fill(0, 0, size);
  }

  function add(x, y, z, red, green = red, blue = red) {
    x *= scale;
    y *= scale;
    z *= scale;
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
    if (i < ox + pad || j < oy + pad || k < oz + pad ||
        i >= ox + nx - pad - 1 || j >= oy + ny - pad - 1 || k >= oz + nz - pad - 1) {
      const deposit = { i, j, k, red, green, blue, x: spread(x - i), y: spread(y - j), z: spread(z - k) };
      deposits.push(deposit);
      return;
    }
    basis(wx, x - i);
    basis(wy, y - j);
    basis(wz, z - k);
    const first = (k - oz - 1) * plane + (j - oy - 1) * line + 3 * (i - ox - 1);
    for (let c = 0; c < 4; c++) for (let b = 0; b < 4; b++) {
      const f = first + c * plane + b * line, yz = wz[c] * wy[b];
      for (let a = 0; a < 4; a++) {
        const q = f + 3 * a, w = yz * wx[a];
        grid[q] += w * red;
        grid[q + 1] += w * green;
        grid[q + 2] += w * blue;
      }
    }
  }

  function diffuse() {
    if (!size) return;
    // The padding leaves a zero boundary on every row through all steps.
    for (const stride of [3, line, plane]) {
      const last = size - stride;
      for (let pass = 0; pass < steps; pass++) {
        work.fill(0, 0, stride);
        work.fill(0, last, size);
        for (let j = stride; j < last; j++)
          work[j] = (grid[j - stride] + 4 * grid[j] + grid[j + stride]) * (1 / 6);
        const swap = grid;
        grid = work;
        work = swap;
      }
    }
  }

  // Batch sampling builds its own block index in Wasm. Keep the scalar
  // index lazy for callers that need individual receivers.
  function exterior(key) {
    while (indexed < deposits.length) {
      const deposit = deposits[indexed++], { i, j, k } = deposit;
      // Index only the eight-cell blocks that can see this contribution.
      for (let a = Math.floor((i - reach) / 8); a <= Math.floor((i + reach) / 8); a++)
        for (let b = Math.floor((j - reach) / 8); b <= Math.floor((j + reach) / 8); b++)
          for (let c = Math.floor((k - reach) / 8); c <= Math.floor((k + reach) / 8); c++) {
            const key = block(a, b, c);
            let list = outer.get(key);
            if (!list) outer.set(key, list = []);
            list.push(deposit);
          }
    }
    return outer.get(key);
  }

  function sampleRGB(x, y, z, out, offset = 0) {
    x *= scale;
    y *= scale;
    z *= scale;
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
    const x0 = i - ox - 1, y0 = j - oy - 1, z0 = k - oz - 1;
    const outside = x0 < -3 || x0 >= nx || y0 < -3 || y0 >= ny || z0 < -3 || z0 >= nz;
    const nearby = deposits.length && Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) >= half - pad - reach &&
      exterior(block(Math.floor(i / 8), Math.floor(j / 8), Math.floor(k / 8)));
    if (!size || (outside && !nearby)) {
      out[offset] = out[offset + 1] = out[offset + 2] = 0;
      return out;
    }
    basis(wx, x - i);
    basis(wy, y - j);
    basis(wz, z - k);
    let red = 0, green = 0, blue = 0;
    // Most receivers lie inside the lattice. Read each four-cell row
    // together, with partial rows only at the outer edge of the field.
    const full = x0 >= 0 && x0 + 3 < nx;
    for (let c = Math.max(0, -z0); !outside && c < 4 && z0 + c < nz; c++) {
      for (let b = Math.max(0, -y0); b < 4 && y0 + b < ny; b++) {
        const f = (z0 + c) * plane + (y0 + b) * line + 3 * x0, yz = wz[c] * wy[b];
        if (full) {
          red += yz * (grid[f] * wx[0] + grid[f + 3] * wx[1] +
            grid[f + 6] * wx[2] + grid[f + 9] * wx[3]);
          green += yz * (grid[f + 1] * wx[0] + grid[f + 4] * wx[1] +
            grid[f + 7] * wx[2] + grid[f + 10] * wx[3]);
          blue += yz * (grid[f + 2] * wx[0] + grid[f + 5] * wx[1] +
            grid[f + 8] * wx[2] + grid[f + 11] * wx[3]);
        } else {
          for (let a = Math.max(0, -x0); a < 4 && x0 + a < nx; a++) {
            const q = f + 3 * a, w = yz * wx[a];
            red += w * grid[q];
            green += w * grid[q + 1];
            blue += w * grid[q + 2];
          }
        }
      }
    }
    if (nearby) for (const d of nearby) {
      if (Math.abs(i - d.i) > reach || Math.abs(j - d.j) > reach || Math.abs(k - d.k) > reach) continue;
      const w = gather(wx, d.x, i - d.i + steps) * gather(wy, d.y, j - d.j + steps) *
        gather(wz, d.z, k - d.k + steps);
      red += w * d.red;
      green += w * d.green;
      blue += w * d.blue;
    }
    // Carry signed pair terms through the filter. Clamp only the detected
    // energy, using a common white reference to preserve channel ratios.
    out[offset] = Math.max(0, red / reference);
    out[offset + 1] = Math.max(0, green / reference);
    out[offset + 2] = Math.max(0, blue / reference);
    return out;
  }

  function sample(x, y, z) {
    sampleRGB(x, y, z, rgb);
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  }

  // One fixed white reference across growth, camera movement and replay.
  begin(rest.map(({ p }) => ({ position: { x: p[0], y: p[1], z: p[2] } })), rest.length);
  for (const { p, weight } of rest) add(p[0], p[1], p[2], unitEnergy * weight);
  diffuse();
  reference = rest.reduce((sum, { p }) => sum + sample(p[0], p[1], p[2]), 0) / rest.length;
  return { begin, add, diffuse, sample, sampleRGB, sigma, interior,
    profiles() { return prepare(this.lattice, deposits); },
    get lattice() { return { grid, nx, ny, nz, ox, oy, oz, scale, reference, size, pad, add,
      interior: deposits.length ? interior : Infinity }; } };
}

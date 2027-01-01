import { poisson, width } from './poisson.js';
import { createKernel } from './kernels.js';
import { referenceDiameter, referenceTime, referenceViscosity } from './dynamics.js';

// Pair the bud radius with the distance viscosity diffuses during one
// relaxation time. The imaginary levels i s and i/s exchange the two
// resolvents. Neither the order of the scales nor a rotation of the
// lattice changes the gain on a Laplacian eigenspace.
const radius = referenceDiameter / 2;
const diffusionLength = Math.sqrt(referenceViscosity * referenceTime);
export function gravityWindow(scale2 = radius * diffusionLength, s = diffusionLength / radius) {
  if (!Number.isFinite(scale2) || scale2 < 0 || !Number.isFinite(s) || s <= 0)
    throw new RangeError('Expected a nonnegative squared length and a positive level');
  return lambda => {
    const z = scale2 * lambda;
    return 1 / ((1 + z * s) * (1 + z / s));
  };
}

// Reuse the exact cell stencil when reading a rendered snapshot without the solver.
export function fieldSampler(n, spacing) {
  const plane = n * n, size = plane * n, center = (n - 1) / 2;
  const indices = new Int32Array(8), weights = new Float64Array(8);
  // A cloud-in-cell source and its receiver use the very same eight
  // weights, including when a cloud straddles a periodic seam.
  const wrap = i => i - n * Math.floor(i / n);
  function stencil(x, y, z) {
    x = x / spacing + center;
    y = y / spacing + center;
    z = z / spacing + center;
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
    const fx = x - i, fy = y - j, fz = z - k;
    const a = wrap(i), b = wrap(j), c = wrap(k);
    const base = a + n * b + plane * c;
    const dx = a + 1 === n ? 1 - n : 1;
    const dy = b + 1 === n ? n - plane : n;
    const dz = c + 1 === n ? plane - size : plane;
    for (let q = 0; q < 8; q++) {
      indices[q] = base + (q & 1 ? dx : 0) + (q & 2 ? dy : 0) + (q & 4 ? dz : 0);
      weights[q] = (q & 1 ? fx : 1 - fx) * (q & 2 ? fy : 1 - fy) * (q & 4 ? fz : 1 - fz);
    }
  }

  function value(x, y, z, values) {
    stencil(x, y, z);
    let at = 0;
    for (let q = 0; q < 8; q++) at += weights[q] * values[indices[q]];
    return at;
  }

  function sample(x, y, z, out, axes) {
    stencil(x, y, z);
    const [gx, gy, gz] = axes;
    let u = 0, v = 0, w = 0;
    for (let q = 0; q < 8; q++) {
      const i = indices[q], f = weights[q];
      u += gx[i] * f;
      v += gy[i] * f;
      w += gz[i] * f;
    }
    out[0] = u;
    out[1] = v;
    out[2] = w;
    return out;
  }

  return { indices, weights, stencil, value, sample };
}

// Particle-mesh gravity shares the periodic pressure grid and its Laplacian.
// The density, gravitational potential and acceleration stay separate from
// the fluid's pressure impulse and staggered face velocities.
export function createGravity(cells = 16, strength = 1, invert) {
  if (!Number.isInteger(cells) || cells < 4 || cells > 64)
    throw new RangeError('Expected 4 to 64 gravity cells per axis');
  if (!Number.isFinite(strength) || strength < 0)
    throw new RangeError('Expected nonnegative finite gravitational strength');
  const n = cells, plane = n * n, size = plane * n, spacing = width / n;
  const invVolume = 1 / spacing ** 3;
  const density = new Float64Array(size), potential = new Float64Array(size);
  const acceleration = Array.from({ length: 3 }, () => new Float64Array(size));
  const sampler = fieldSampler(n, spacing);
  const { indices, weights, stencil } = sampler;
  const wasm = n === 16 && createKernel('history', 4 * size * 8);
  const workspace = wasm && new Float64Array(wasm.memory.buffer, wasm.base, 4 * size);
  const directions = wasm && acceleration.map((_, k) => workspace.subarray((k + 1) * size, (k + 2) * size));
  invert ??= poisson(n, spacing);
  let mass = 0;

  function begin() {
    mass = 0;
    density.fill(0);
    potential.fill(0);
    for (const axis of acceleration) axis.fill(0);
  }

  function deposit(x, y, z, m, store) {
    if (!Number.isFinite(m) || m < 0 || !Number.isFinite(m * invVolume) ||
        !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z))
      throw new RangeError('Expected a finite position and nonnegative finite mass');
    stencil(x, y, z);
    store?.(indices, weights, m);
    mass += m;
    for (let q = 0; q < 8; q++) density[indices[q]] += weights[q] * m * invVolume;
  }

  // The live metric needs both the current density and a history of
  // individual deposits. Compute each stencil just once for the two.
  function clouds(capacity, target) {
    if (!wasm) return;
    const kernel = createKernel('history', 8 * (size + 16 * capacity));
    const { memory, base, exports } = kernel;
    const data = new Float64Array(memory.buffer, base, size + 16 * capacity);
    return (centers, masses, count) => {
      if (count > capacity || count < 0 || !Number.isInteger(count) ||
          masses.length < count || centers.length < 3 * count) throw new RangeError('Invalid cloud size');
      data.set(centers.subarray(0, 3 * count), size);
      data.set(masses.subarray(0, count), size + 3 * count);
      mass = exports.deposit(base, count, spacing, invVolume);
      if (mass < 0) throw new RangeError('Expected a finite position and nonnegative finite mass');
      density.set(data.subarray(0, size));
      target.values.set(data.subarray(size + 4 * count, size + 12 * count));
      target.indices.set(new Int32Array(memory.buffer, base + 8 * (size + 12 * count), 8 * count));
      target.count = count;
    };
  }

  function solvePotential(rho, total, result) {
    if (!total || !strength) {
      result.fill(0);
      return;
    }
    // A periodic Laplacian has zero mean. Subtract the homogeneous
    // density before inversion and let the pressure solver fix the gauge.
    const mean = total / width ** 3, factor = 4 * Math.PI * strength;
    for (let i = 0; i < size; i++) result[i] = factor * (rho[i] - mean);
    invert(result);
  }

  function solve() {
    solvePotential(density, mass, potential);
    gradient(potential, acceleration);
  }

  function gradient(values, result) {
    // The centered derivative is skew-adjoint and commutes with this
    // inverse Laplacian. Matched gather/deposit therefore gives equal
    // and opposite pair forces, and zero self-force to roundoff.
    const scale = 0.5 / spacing;
    if (wasm) {
      workspace.set(values);
      wasm.exports.gradient(wasm.base, wasm.base + size * 8, scale);
      for (let k = 0; k < 3; k++) result[k].set(directions[k]);
      return;
    }
    for (let axis = 0, stride = 1; axis < 3; axis++, stride *= n) {
      const g = result[axis], span = n * stride;
      for (let i = 0; i < size; i++) {
        const within = i % span;
        const previous = i - stride + (within < stride ? span : 0);
        const next = i + stride - (within >= span - stride ? span : 0);
        g[i] = (values[previous] - values[next]) * scale;
      }
    }
  }

  const value = (x, y, z, values = potential) => sampler.value(x, y, z, values);
  const sample = (x, y, z, out, axes = acceleration) => sampler.sample(x, y, z, out, axes);

  return { begin, deposit, clouds, solve, solvePotential, sample, value, gradient, density, potential, acceleration, cells, width, spacing, strength,
    get mass() { return mass; } };
}

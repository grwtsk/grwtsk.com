import { sphereDirections } from './circle.js';
import { lightSpeed } from './dynamics.js';
import { createKernel } from './kernels.js';

const unitRate = () => 1;

// Gauss–Legendre latitude bands and uniform longitudes integrate
// spherical harmonic products through the requested degree. Normalize
// the weights to unit area so the addition theorem needs no 4π.
function quadrature(degree) {
  const bands = degree + 1, steps = 2 * degree + 1;
  const grid = [];
  for (let i = 0; i < bands; i++) {
    let z = Math.cos(Math.PI * (i + 0.75) / (bands + 0.5)), slope;
    for (let k = 0; k < 20; k++) {
      let p = 1, q = 0;
      for (let j = 1; j <= bands; j++)
        [p, q] = [((2 * j - 1) * z * p - (j - 1) * q) / j, p];
      slope = bands * (q - z * p) / (1 - z * z);
      if (Math.abs(p / slope) < Number.EPSILON) break;
      z -= p / slope;
    }
    const r = Math.sqrt(1 - z * z), weight = 1 / (steps * r * r * slope * slope);
    for (let j = 0; j < steps; j++) {
      const angle = 2 * Math.PI * j / steps;
      grid.push({ x: r * Math.cos(angle), y: r * Math.sin(angle), z, weight, strength: 0 });
    }
  }
  return grid;
}

// Invert the negative spherical Laplacian on every nonconstant
// harmonic. Differentiate the zonal kernel at n · n′ using the
// recurrence for P′_l. The constant (net flux) mode drops out.
function kernel(t, degree, out) {
  let prev = 0, p = 1, sum = 1.5, radial = 0;
  for (let l = 2; l <= degree; l++) {
    const next = ((2 * l - 1) * t * p - l * prev) / (l - 1);
    prev = p;
    p = next;
    const weight = (2 * l + 1) / (l * (l + 1));
    sum += weight * p;
    // Differentiate r^l P_l(t) on r = 1. The additional normal
    // coefficient l P_l − t P′_l equals −P′_(l−1).
    radial -= weight * prev;
  }
  out[0] = sum;
  out[1] = radial;
}

function surfaceStep(positions, grid, degree) {
  const size = 4096, n = positions.length;
  const length = 4 * size + n + 5 * grid.length + degree - 1;
  const wasm = createKernel('surface', 8 * length, { math: Math });
  if (!wasm) return null;
  const buffer = new Float64Array(wasm.memory.buffer, wasm.base, length);
  const potential = buffer.subarray(3 * size, 4 * size);
  const roots = buffer.subarray(4 * size, 4 * size + n);
  let j = 4 * size + n;
  for (const { x, y, z, weight } of grid) {
    buffer.set([x, y, z, weight], j);
    j += 5;
  }
  for (let l = 2; l <= degree; l++) buffer[j++] = (2 * l + 1) / (l * (l + 1));
  return (dt, fluid, rate, radius) => {
    buffer.set(fluid.faces);
    if (rate === unitRate) potential.fill(0);
    else potential.set(rate.potential);
    roots.set(positions);
    if (!wasm.exports.sphere(wasm.base, roots.byteOffset, n / 3, degree, radius, dt,
      fluid.spacing, 1 / (lightSpeed * lightSpeed))) throw new RangeError('Expected a positive local clock rate');
    positions.set(roots);
  };
}

export function createSphereFlow(marks) {
  const positions = Float64Array.from(sphereDirections(marks).flat());
  const probe = [0, 0, 0], low = [0, 0, 0], high = [0, 0, 0];
  const weights = [0, 0], curl = [0, 0, 0], midpoint = [0, 0, 0];
  let radius = 1, degree, grid, step;

  // Resizing changes the radial scale without resetting the trajectory.
  function at(next) {
    if (!(next > 0 && Number.isFinite(next))) throw new RangeError('Expected a positive sphere radius');
    if (next !== radius) {
      for (let i = 0; i < positions.length; i += 3) {
        const scale = next / Math.hypot(positions[i], positions[i + 1], positions[i + 2]);
        for (let k = i; k < i + 3; k++) positions[k] *= scale;
      }
      radius = next;
    }
    return positions;
  }

  // A three-dimensional incompressible flow can still compress
  // surface tracers. Keep its normal vorticity and reconstruct the
  // divergence-free part of the surface flow via a stream function.
  function project(fluid) {
    const h = fluid.spacing;
    for (const node of grid) {
      probe[0] = radius * node.x;
      probe[1] = radius * node.y;
      probe[2] = radius * node.z;
      curl.fill(0);
      for (let i = 0; i < 3; i++) {
        const center = probe[i], j = (i + 1) % 3, k = (i + 2) % 3;
        probe[i] = center - h;
        fluid.sample(probe, low);
        probe[i] = center + h;
        fluid.sample(probe, high);
        probe[i] = center;
        curl[k] += high[j] - low[j];
        curl[j] -= high[k] - low[k];
      }
      node.strength = node.weight * (curl[0] * node.x + curl[1] * node.y + curl[2] * node.z) / (2 * h);
    }
  }

  // The cross product with the radius discards the radial component
  // of the gradient. A uniform angular velocity is reproduced exactly.
  function rotation(rate, x, y, z) {
    const clock = rate(x, y, z);
    if (!(clock > 0 && Number.isFinite(clock))) throw new RangeError('Expected a positive local clock rate');
    curl.fill(0);
    let radial = 0;
    for (const node of grid) {
      const t = (node.x * x + node.y * y + node.z * z) / radius;
      kernel(t, degree, weights);
      const factor = node.strength * weights[0];
      radial += node.strength * weights[1];
      curl[0] += factor * node.x;
      curl[1] += factor * node.y;
      curl[2] += factor * node.z;
    }
    curl[0] = clock * (curl[0] + radial * x / radius);
    curl[1] = clock * (curl[1] + radial * y / radius);
    curl[2] = clock * (curl[2] + radial * z / radius);
  }

  // Rodrigues rotation integrates a frozen angular velocity exactly.
  // Renormalize after each rotation to remove accumulated roundoff.
  function rotate(x, y, z, dt, out, i) {
    const speed = Math.hypot(curl[0], curl[1], curl[2]);
    if (!speed) {
      out[i] = x;
      out[i + 1] = y;
      out[i + 2] = z;
      return;
    }
    const a = curl[0] / speed, b = curl[1] / speed, c = curl[2] / speed;
    const angle = speed * dt, cos = Math.cos(angle), sin = Math.sin(angle);
    const along = (1 - cos) * (a * x + b * y + c * z);
    const u = cos * x + sin * (b * z - c * y) + along * a;
    const v = cos * y + sin * (c * x - a * z) + along * b;
    const w = cos * z + sin * (a * y - b * x) + along * c;
    const scale = radius / Math.hypot(u, v, w);
    out[i] = scale * u;
    out[i + 1] = scale * v;
    out[i + 2] = scale * w;
  }

  // The caller supplies one fluid substep. Re-evaluate both rotation
  // and clock on the sphere halfway along each root's own path.
  function advance(dt, fluid, rate = unitRate) {
    if (!Number.isFinite(dt) || dt < 0) throw new RangeError('Expected a nonnegative sphere step');
    if (!dt) return;
    if (!(fluid.spacing > 0 && Number.isFinite(fluid.spacing))) throw new RangeError('Invalid fluid spacing');
    // Resolve wavelengths of at least two grid spacings around a
    // great circle, retaining the rigid rotation mode on small spheres.
    const limit = Math.max(1, Math.floor(Math.PI * radius / fluid.spacing));
    if (degree !== limit) {
      degree = limit;
      grid = quadrature(degree);
      step = undefined;
    }
    if (fluid.faces?.length === 3 * 4096 && (rate === unitRate || rate.potential?.length === 4096)) {
      if (step === undefined) step = surfaceStep(positions, grid, degree);
      if (step) return step(dt, fluid, rate, radius);
    }
    project(fluid);
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i], y = positions[i + 1], z = positions[i + 2];
      rotation(rate, x, y, z);
      rotate(x, y, z, dt / 2, midpoint, 0);
      rotation(rate, midpoint[0], midpoint[1], midpoint[2]);
      rotate(x, y, z, dt, positions, i);
    }
  }
  return { at, advance };
}

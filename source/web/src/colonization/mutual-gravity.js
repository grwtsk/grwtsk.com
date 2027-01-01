import { createKernel } from './kernels.js';

// Isolated, mutually interacting masses with Plummer softening. Approximate
// disjoint distant groups together so both get their reaction in one visit.
const opening = 0.65;
const leafSize = 6;

export function createMutualGravity(capacity, strength, softening) {
  if (!Number.isSafeInteger(capacity) || capacity < 0 || !Number.isFinite(strength) || strength < 0 ||
      !Number.isFinite(softening) || softening <= 0) throw new RangeError('Invalid mutual gravity parameters');
  const eps2 = softening * softening;
  const kernel = createKernel('gravity', 448 * capacity);
  const run = kernel ? treeKernel(kernel, capacity, strength, eps2) : treeFallback(capacity, strength, eps2);
  return function solve(centers, masses, count, acceleration) {
    if (!Number.isInteger(count) || count < 0 || count > capacity || count > masses.length ||
        3 * count > centers.length || 3 * count > acceleration.length) throw new RangeError('Invalid gravity count');
    if (count < 2 || !strength) return acceleration.fill(0, 0, 3 * count);
    return run(centers, masses, count, acceleration);
  };
}

function treeKernel({ memory, base, exports }, capacity, strength, eps2) {
  // See kernels/gravity.rs. Each slot uses 32 bytes of input and 416 of
  // scratch. The kernel writes the output back over the input positions.
  const xyz = new Float64Array(memory.buffer, base, 3 * capacity);
  const weights = new Float64Array(memory.buffer, base + xyz.byteLength, capacity);
  const scratch = weights.byteOffset + weights.byteLength;
  return (centers, masses, count, acceleration) => {
    xyz.set(centers.length <= xyz.length ? centers : centers.slice(0, 3 * count));
    weights.set(masses.length <= capacity ? masses : masses.slice(0, count));
    if (!exports.solve(base, weights.byteOffset, scratch, count, strength, eps2, opening ** 2, leafSize))
      throw new RangeError('Expected a finite position and positive finite mass');
    if (acceleration.set) acceleration.set(count === capacity ? xyz : xyz.subarray(0, 3 * count));
    else for (let i = 0; i < 3 * count; i++) acceleration[i] = xyz[i];
    return acceleration;
  };
}

function treeFallback(capacity, strength, eps2) {
  // Particles, followed by at most 2 * capacity - 1 binary tree nodes.
  const field = () => new Float64Array(3 * capacity);
  const x = field(), y = field(), z = field(), mass = field();
  const ax = field(), ay = field(), az = field(), radius = field();
  const order = new Int32Array(capacity);
  const index = () => new Int32Array(3 * capacity);
  const first = index(), end = index(), left = index(), right = index();
  const xx = field(), yy = field(), zz = field(), xy = field(), yz = field(), zx = field();
  const txx = field(), tyy = field(), tzz = field(), txy = field(), tyz = field(), tzx = field();
  let next;

  function build(lo, hi) {
    const node = next++;
    first[node] = lo;
    end[node] = hi;
    let m = 0, sx = 0, sy = 0, sz = 0;
    let xmin = Infinity, ymin = Infinity, zmin = Infinity;
    let xmax = -Infinity, ymax = -Infinity, zmax = -Infinity;
    for (let j = lo; j < hi; j++) {
      const i = order[j], w = mass[i];
      m += w;
      sx += w * x[i];
      sy += w * y[i];
      sz += w * z[i];
      xmin = Math.min(xmin, x[i]); xmax = Math.max(xmax, x[i]);
      ymin = Math.min(ymin, y[i]); ymax = Math.max(ymax, y[i]);
      zmin = Math.min(zmin, z[i]); zmax = Math.max(zmax, z[i]);
    }
    mass[node] = m;
    x[node] = sx / m;
    y[node] = sy / m;
    z[node] = sz / m;
    // Second moments per unit mass about this group's center.
    let r2 = 0;
    xx[node] = yy[node] = zz[node] = xy[node] = yz[node] = zx[node] = 0;
    txx[node] = tyy[node] = tzz[node] = txy[node] = tyz[node] = tzx[node] = 0;
    for (let j = lo; j < hi; j++) {
      const i = order[j], w = mass[i] / m;
      const a = x[i] - x[node], b = y[i] - y[node], c = z[i] - z[node];
      r2 = Math.max(r2, a * a + b * b + c * c);
      xx[node] += w * a * a;
      yy[node] += w * b * b;
      zz[node] += w * c * c;
      xy[node] += w * a * b;
      yz[node] += w * b * c;
      zx[node] += w * c * a;
    }
    radius[node] = Math.sqrt(r2);
    const dx = xmax - xmin, dy = ymax - ymin, dz = zmax - zmin;
    if (hi - lo <= leafSize || !(dx || dy || dz)) {
      left[node] = 0;
      return node;
    }
    const axis = dx >= dy && dx >= dz ? x : dy >= dz ? y : z;
    const mid = axis === x ? (xmin + xmax) / 2 : axis === y ? (ymin + ymax) / 2 : (zmin + zmax) / 2;
    let cut = lo;
    for (let j = lo; j < hi; j++) {
      const i = order[j];
      if (axis[i] < mid) {
        order[j] = order[cut];
        order[cut++] = i;
      }
    }
    // If rounding places the midpoint on an endpoint, keep making progress.
    if (cut === lo || cut === hi) cut = (lo + hi) >>> 1;
    left[node] = build(lo, cut);
    right[node] = build(cut, hi);
    return node;
  }

  function pair(i, j, dx, dy, dz, f) {
    const a = mass[j] * f, b = mass[i] * f;
    ax[i] += a * dx;
    ay[i] += a * dy;
    az[i] += a * dz;
    ax[j] -= b * dx;
    ay[j] -= b * dy;
    az[j] -= b * dz;
  }

  // Differentiate one second-order expansion of the pair potential. The
  // tidal gradient inside each group transfers angular momentum. Keeping
  // the matching center correction cancels the resulting torque exactly.
  function distant(i, j, dx, dy, dz, d2) {
    const f = strength / (d2 * Math.sqrt(d2)), q = 3 / d2;
    const a = xx[i] + xx[j], b = yy[i] + yy[j], c = zz[i] + zz[j];
    const d = xy[i] + xy[j], e = yz[i] + yz[j], g = zx[i] + zx[j];
    const u = a * dx + d * dy + g * dz;
    const v = d * dx + b * dy + e * dz;
    const w = g * dx + e * dy + c * dz;
    const scale = 1 + 0.5 * q * (5 * (u * dx + v * dy + w * dz) / d2 - a - b - c);
    pair(i, j, scale * dx - q * u, scale * dy - q * v, scale * dz - q * w, f);
    tidal(i, f * mass[j], q, dx, dy, dz);
    tidal(j, f * mass[i], q, dx, dy, dz);
  }

  function tidal(i, f, q, dx, dy, dz) {
    txx[i] += f * (q * dx * dx - 1);
    tyy[i] += f * (q * dy * dy - 1);
    tzz[i] += f * (q * dz * dz - 1);
    txy[i] += f * q * dx * dy;
    tyz[i] += f * q * dy * dz;
    tzx[i] += f * q * dz * dx;
  }

  function interact(a, b) {
    if (a === b && left[a]) {
      interact(left[a], left[a]);
      interact(left[a], right[a]);
      interact(right[a], right[a]);
      return;
    }
    if (a !== b) {
      const dx = x[b] - x[a], dy = y[b] - y[a], dz = z[b] - z[a];
      const r2 = dx * dx + dy * dy + dz * dz;
      if ((radius[a] + radius[b]) ** 2 < opening ** 2 * r2) {
        distant(a, b, dx, dy, dz, r2 + eps2);
        return;
      }
      // Open the larger cell first. A leaf still interacts exactly with
      // all other leaves whose bounding spheres fail the opening test.
      if (left[a] && (!left[b] || radius[a] >= radius[b])) {
        interact(left[a], b);
        interact(right[a], b);
        return;
      }
      if (left[b]) {
        interact(a, left[b]);
        interact(a, right[b]);
        return;
      }
    }
    for (let p = first[a]; p < end[a]; p++) {
      const i = order[p];
      for (let q = a === b ? p + 1 : first[b]; q < end[b]; q++) {
        const j = order[q], dx = x[j] - x[i], dy = y[j] - y[i], dz = z[j] - z[i];
        const d2 = dx * dx + dy * dy + dz * dz + eps2;
        pair(i, j, dx, dy, dz, strength / (d2 * Math.sqrt(d2)));
      }
    }
  }

  function inherit(i, j) {
    const a = x[j] - x[i], b = y[j] - y[i], c = z[j] - z[i];
    ax[j] += ax[i] + txx[i] * a + txy[i] * b + tzx[i] * c;
    ay[j] += ay[i] + txy[i] * a + tyy[i] * b + tyz[i] * c;
    az[j] += az[i] + tzx[i] * a + tyz[i] * b + tzz[i] * c;
    if (j < capacity) return;
    txx[j] += txx[i]; tyy[j] += tyy[i]; tzz[j] += tzz[i];
    txy[j] += txy[i]; tyz[j] += tyz[i]; tzx[j] += tzx[i];
  }

  return function solve(centers, masses, count, acceleration) {
    for (let i = 0; i < count; i++) {
      order[i] = i;
      mass[i] = masses[i];
      x[i] = centers[3 * i];
      y[i] = centers[3 * i + 1];
      z[i] = centers[3 * i + 2];
      if (!(mass[i] > 0) || !Number.isFinite(mass[i] + x[i] + y[i] + z[i]))
        throw new RangeError('Expected a finite position and positive finite mass');
    }
    next = capacity;
    const root = build(0, count);
    ax.fill(0, 0, next);
    ay.fill(0, 0, next);
    az.fill(0, 0, next);
    interact(root, root);
    // Parents precede their children. Accumulate the far field once.
    for (let i = root; i < next; i++) {
      if (left[i]) {
        inherit(i, left[i]);
        inherit(i, right[i]);
      } else for (let p = first[i]; p < end[i]; p++) {
        const j = order[p];
        inherit(i, j);
        acceleration[3 * j] = ax[j];
        acceleration[3 * j + 1] = ay[j];
        acceleration[3 * j + 2] = az[j];
      }
    }
    return acceleration;
  };
}

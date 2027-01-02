import { amplitude } from './light-field.js';
import { createKernel } from './kernels.js';

// Integrate the signed field over world space once, before projection.
// For a radial wave g(t) = a(t²) exp(2it) on 0 <= t <= 1, tabulate the
// primitive of t g(t). The angular integral on a spherical shell then
// needs two lookups, independent of screen size and camera direction.
const bins = 2048;
const re = new Float64Array(bins + 1), im = new Float64Array(bins + 1);
const dre = new Float64Array(bins + 1), dim = new Float64Array(bins + 1);
let norm = 0;
for (let i = 1; i <= bins; i++) {
  const t = i / bins, m = (i - 0.5) / bins;
  const end = t * amplitude(t * t), mid = m * amplitude(m * m);
  dre[i] = end * Math.cos(2 * t);
  dim[i] = end * Math.sin(2 * t);
  re[i] = re[i - 1] + (dre[i - 1] + 4 * mid * Math.cos(2 * m) + dre[i]) / (6 * bins);
  im[i] = im[i - 1] + (dim[i - 1] + 4 * mid * Math.sin(2 * m) + dim[i]) / (6 * bins);
  norm += (dre[i - 1] ** 2 + dim[i - 1] ** 2 + 4 * mid ** 2 + end ** 2) / (6 * bins);
}

// A unit-amplitude radial source with support R has energy unitEnergy R³.
export const unitEnergy = 4 * Math.PI * norm;

// The visible bud and its surrounding volume share this source power.
export function channelPower(wave, c) {
  return wave[2 * c] ** 2 + wave[2 * c + 1] ** 2;
}

function primitive(values, slopes, t) {
  if (t >= 1) return values[bins];
  const i = Math.floor(t * bins), x = t * bins - i, u = 1 - x;
  return values[i] + x * x * (3 - 2 * x) * (values[i + 1] - values[i]) +
    x * u * (u * slopes[i] - x * slopes[i + 1]) / bins;
}

// Eight-point Gauss–Legendre on each smooth part of the radial integral.
const nodes = [-0.9602898564975363, -0.7966664774136267, -0.525532409916329,
  -0.1834346424956498, 0.1834346424956498, 0.525532409916329, 0.7966664774136267, 0.9602898564975363];
const weights = [0.1012285362903763, 0.2223810344533745, 0.3137066458778873,
  0.362683783378362, 0.362683783378362, 0.3137066458778873, 0.2223810344533745, 0.1012285362903763];

// Integral of g_a conjugate(g_b) over the intersection of two spheres.
// Center shells of radius r on the smaller source. The distance s from
// the other source runs from |r-d| to min(b,r+d), with volume element
// 2π r s dr ds / d. Split where either bound changes form.
function overlap(out, a, b, d) {
  const concentric = d <= Math.sqrt(Number.EPSILON) * b;
  if (concentric && a === b) {
    out[0] = unitEnergy * a ** 3;
    out[1] = 0;
    return;
  }
  let x = 0, y = 0, lo = Math.max(0, d - b);
  while (lo < a) {
    let hi = a;
    if (lo < d) hi = Math.min(hi, d);
    if (lo < b - d) hi = Math.min(hi, b - d);
    const half = (hi - lo) / 2;
    for (let i = 0; i < nodes.length; i++) {
      const r = lo + half * (1 + nodes[i]), t = r / a;
      const gain = weights[i] * half * r * amplitude(t * t);
      const ar = gain * Math.cos(2 * t), ai = gain * Math.sin(2 * t);
      let br, bi;
      if (concentric) {
        const u = r / b, shell = 4 * Math.PI * r * amplitude(u * u);
        br = shell * Math.cos(2 * u);
        bi = shell * Math.sin(2 * u);
      } else {
        const u = Math.abs(r - d) / b, v = (r + d) / b, scale = 2 * Math.PI * b * b / d;
        br = scale * (primitive(re, dre, v) - primitive(re, dre, u));
        bi = scale * (primitive(im, dim, v) - primitive(im, dim, u));
      }
      x += ar * br + ai * bi;
      y += ai * br - ar * bi;
    }
    lo = hi;
  }
  out[0] = x;
  out[1] = y;
}

// Scaling all radii and distances by b scales the overlap by b³. Store
// the result per a³ so a tiny sphere keeps its relative accuracy. Use
// separate charts for containment and partial overlap so even a thin
// grazing region occupies an entire table, however small a / b becomes.
const intervals = 96;
let table;
export function overlapTable() {
  if (table) return table;
  const values = new Float64Array(4 * (intervals + 1) ** 2), pair = new Float64Array(2);
  let at = 0;
  for (let chart = 0; chart < 2; chart++) for (let i = 0; i <= intervals; i++) {
    // The limit at zero is the volume integral of the smaller wave
    // times the (constant) other wave. Evaluate just inside that limit.
    const a = Math.max(1e-7, i / intervals);
    for (let j = 0; j <= intervals; j++) {
      const t = j / intervals, d = chart ? 1 - a + 2 * a * t : (1 - a) * t;
      overlap(pair, a, 1, d);
      values[at++] = pair[0] / a ** 3;
      values[at++] = pair[1] / a ** 3;
    }
  }
  return table = values;
}

function volumeKernel() {
  let kernel, capacity = 0;
  return (lamps, count, lattice, power) => {
    if (kernel === null || !lattice?.size || count < 128) return false;
    const { grid, nx, ny, nz, ox, oy, oz, scale, size, pad, add } = lattice;
    const length = 4 * (intervals + 1) ** 2;
    // The second heat grid doubles as four 64-bin tables of u64 masks
    // during the overlap sweep. Both u64 and f64 occupy one slot here.
    const scratch = Math.max(size, 4 * 64 * Math.ceil(count / 64));
    const exterior = length + 3 + 13 * count + size + scratch;
    const required = exterior + 6 * count;
    if (required > capacity) {
      capacity = Math.max(required, capacity * 2);
      kernel = createKernel('lighting', capacity * 8);
      if (!kernel) return false;
      new Float64Array(kernel.memory.buffer, kernel.base, length).set(overlapTable());
    }
    const { memory, base, exports } = kernel;
    const start = base + 8 * length;
    const packed = new Float64Array(memory.buffer, start + 24, 10 * count);
    for (let i = 0; i < count; i++) {
      const j = 10 * i, { position: p, distance, userData } = lamps[i];
      packed[j] = p.x;
      packed[j + 1] = p.y;
      packed[j + 2] = p.z;
      packed[j + 3] = distance;
      packed.set(userData.wave, j + 4);
    }
    const room = Math.floor((capacity - exterior) / 6);
    const used = exports.integrate(base, intervals, count, unitEnergy, scale, nx, ny, nz, ox, oy, oz, pad, room);
    // If even the overlap midpoints lie mostly outside the grid, fall
    // back to the streaming integrator before publishing any deposits.
    if (used > room) return false;
    power.set(new Float64Array(memory.buffer, start, 3));
    grid.set(new Float64Array(memory.buffer, start + 24 + 8 * 13 * count, size));
    const out = new Float64Array(memory.buffer, base + 8 * exterior, 6 * used);
    for (let i = 0; i < out.length; i += 6)
      add(out[i], out[i + 1], out[i + 2], out[i + 3], out[i + 4], out[i + 5]);
    return true;
  };
}

// The spatial mean is the fully mixed part of the illumination. Expand
// |ΣE|² into diagonal and pair terms so even empty space between two
// emitters contributes when their fields meet there. A sweep on x skips
// disjoint volumes. The same channel integrals drive the total flux and
// local diffusion. Pairs may reinforce one channel and cancel another.
export function lightVolume() {
  const fast = volumeKernel();
  const order = [], power = new Float64Array(3), product = new Float64Array(2);
  const rgb = new Float64Array(3);
  const left = lamp => lamp.position.x - lamp.distance;
  const byLeft = (a, b) => left(a) - left(b);
  return function integrate(lamps, count, field) {
    field?.begin(lamps, count);
    if (fast(lamps, count, field?.lattice, power)) return power;
    order.length = count;
    power.fill(0);
    for (let i = 0; i < count; i++) order[i] = lamps[i];
    order.sort(byLeft);
    for (let i = 0; i < count; i++) {
      const lamp = order[i], R = lamp.distance, w = lamp.userData.wave;
      const volume = unitEnergy * R ** 3;
      for (let c = 0; c < 3; c++) {
        rgb[c] = volume * channelPower(w, c);
        power[c] += rgb[c];
      }
      field?.add(lamp.position.x, lamp.position.y, lamp.position.z, rgb[0], rgb[1], rgb[2]);
      const end = lamp.position.x + R;
      for (let j = i + 1; j < count; j++) {
        const other = order[j];
        if (left(other) >= end) break;
        const d2 = lamp.position.distanceToSquared(other.position);
        if (d2 >= (R + other.distance) ** 2) continue;
        const a = R <= other.distance ? lamp : other, b = a === lamp ? other : lamp;
        const d = Math.sqrt(d2);
        overlap(product, a.distance, b.distance, d);
        const A = a.userData.wave, B = b.userData.wave;
        for (let c = 0; c < 3; c++) {
          const k = 2 * c;
          const real = A[k] * B[k] + A[k + 1] * B[k + 1];
          const imag = A[k + 1] * B[k] - A[k] * B[k + 1];
          rgb[c] = 2 * (real * product[0] - imag * product[1]);
          power[c] += rgb[c];
        }
        if (field && (rgb[0] || rgb[1] || rgb[2])) {
          // Localize the signed integral at the midpoint of the common
          // axial interval. A fully contained sphere uses its own center.
          const t = d ? Math.max(0, d - b.distance + a.distance) / (2 * d) : 0;
          const p = a.position, q = b.position;
          field.add(p.x + t * (q.x - p.x), p.y + t * (q.y - p.y), p.z + t * (q.z - p.z),
            rgb[0], rgb[1], rgb[2]);
        }
      }
    }
    for (let c = 0; c < 3; c++) power[c] = Math.max(0, power[c]);
    field?.diffuse();
    return power;
  };
}

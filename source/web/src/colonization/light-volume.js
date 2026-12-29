import { Vector3 } from 'three';
import { amplitude } from './light-field.js';

// Isotropic single scattering in an optically thin volume. Distances on
// each ray are world lengths, so there is no mixing across empty depth.
// The density and the camera exposure are common to the entire scene.
const isotropic = 1 / (4 * Math.PI);

// Six-point Gauss–Legendre on smooth subintervals. These nodes are
// integration weights only. No lights are inserted along a connection.
const nodes = [-0.932469514203152, -0.6612093864662645, -0.2386191860831969,
  0.2386191860831969, 0.6612093864662645, 0.932469514203152];
const weights = [0.1713244923791704, 0.3607615730481386, 0.467913934572691,
  0.467913934572691, 0.3607615730481386, 0.1713244923791704];

// Tabulate the radial propagator and the Abel projection of its power.
// The lookup is in d/R for the wave and d²/R² for the chord integral.
const bins = 4096;
const real = new Float64Array(bins + 2), imag = new Float64Array(bins + 2);
const chord = new Float64Array(bins + 1);
for (let j = 0; j < bins; j++) {
  const u = j / bins, a = amplitude(u * u);
  real[j] = a * Math.cos(2 * u);
  imag[j] = a * Math.sin(2 * u);
  const h = Math.sqrt(1 - u);
  // Simpson integration over the positive half of a complete chord.
  const n = 64;
  let sum = amplitude(u) ** 2;
  for (let i = 1; i < n; i++) sum += (i % 2 ? 4 : 2) * amplitude(u + (h * i / n) ** 2) ** 2;
  chord[j] = 2 * h * sum / (3 * n);
}
function lookup(table, x) {
  if (x >= bins) return 0;
  const i = x | 0;
  return table[i] + (x - i) * (table[i + 1] - table[i]);
}

// Integrate g_a conj(g_b) only along the common part of the two chords.
// Split at closest approach to each center (cusps on axial rays).
function product(out, lo, hi, za, qa, ia, zb, qb, ib) {
  let re = 0, im = 0;
  while (lo < hi) {
    let end = hi;
    if (lo < za) end = Math.min(end, za);
    if (lo < zb) end = Math.min(end, zb);
    const half = (end - lo) / 2, center = lo + half;
    for (let i = 0; i < nodes.length; i++) {
      const z = center + half * nodes[i];
      const a = bins * Math.sqrt(qa + ((z - za) * ia) ** 2);
      const b = bins * Math.sqrt(qb + ((z - zb) * ib) ** 2);
      const j = a | 0, k = b | 0;
      const ar = real[j] + (a - j) * (real[j + 1] - real[j]);
      const ai = imag[j] + (a - j) * (imag[j + 1] - imag[j]);
      const br = real[k] + (b - k) * (real[k + 1] - real[k]);
      const bi = imag[k] + (b - k) * (imag[k + 1] - imag[k]);
      const w = half * weights[i];
      re += w * (ar * br + ai * bi);
      im += w * (ai * br - ar * bi);
    }
    lo = end;
  }
  out[0] = re;
  out[1] = im;
}

// Integrate a tent footprint for the camera after detecting power.
// This preserves flux and smooths the resampled image without mixing
// the phases of adjacent viewing rays.
function display(field, dark, reference) {
  const { power, filtered, data, width } = field;
  const stride = 3 * width;
  for (let j = 0; j < power.length; j++) {
    const col = j % stride;
    filtered[j] = (power[col < 3 ? j : j - 3] + 2 * power[j] +
      power[col + 3 >= stride ? j : j + 3]) / 4;
  }
  for (let j = 0, k = 0; j < power.length; j += 3, k += 4) {
    // Clamp roundoff only after the full signed sum. Compress the peak
    // once for all channels so interference determines the chromaticity.
    const prev = j < stride ? j : j - stride, next = j + stride >= power.length ? j : j + stride;
    const r = Math.max(0, (filtered[prev] + 2 * filtered[j] + filtered[next]) / 4);
    const g = Math.max(0, (filtered[prev + 1] + 2 * filtered[j + 1] + filtered[next + 1]) / 4);
    const b = Math.max(0, (filtered[prev + 2] + 2 * filtered[j + 2] + filtered[next + 2]) / 4);
    const peak = Math.max(r, g, b);
    if (!peak) {
      data[k] = data[k + 1] = data[k + 2] = dark ? 255 : 0;
      data[k + 3] = 0;
      continue;
    }
    const level = Math.sqrt(peak / reference);
    data[k + 3] = 255 * level / (1 + level);
    // The paper theme uses dark ink for achromatic light. Preserve the
    // hue of chromatic light by subtracting only the neutral component.
    const floor = dark ? 0 : Math.min(r, g, b);
    data[k] = srgb((r - floor) / peak);
    data[k + 1] = srgb((g - floor) / peak);
    data[k + 2] = srgb((b - floor) / peak);
  }
}

function srgb(x) {
  return 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
}

// Resolve the diffuse pass separately from the full-resolution silhouettes.
// For a Gaussian of half-power radius r the modulation at Nyquist falls
// below one display code at pitch πr/(2√(ln 2 ln 255)). Oversample twice
// for the phase terms. Use every resting radius to keep the sampling
// lattice fixed over growth, contact, camera rotation and rewind.
export function volumePitch(emitters, height, camera) {
  let area = 0, n = 0;
  for (const emitter of emitters) {
    if (!emitter?.radius) continue;
    area += emitter.radius ** 2;
    n++;
  }
  const depth = camera.isPerspectiveCamera ? camera.position.length() : 1;
  if (!n || !depth) return 1;
  const radius = Math.sqrt(area / n) * camera.projectionMatrix.elements[5] * height / (2 * depth);
  const pitch = Math.PI * radius / (4 * Math.sqrt(Math.LN2 * Math.log(255)));
  return Math.max(1, pitch);
}

export function lightVolume() {
  const field = {}, center = new Vector3(), integral = new Float64Array(2);
  const pool = [], visible = [];
  let inv, previousX, previousY;
  return function integrate(lamps, count, camera, width, height, dark = true) {
    const projection = camera.projectionMatrix.elements, perspective = camera.isPerspectiveCamera;
    const fx = projection[0] * width / 2, fy = projection[5] * height / 2;
    if (field.width !== width || field.height !== height) {
      field.width = width;
      field.height = height;
      field.power = new Float64Array(3 * width * height);
      field.filtered = new Float64Array(field.power.length);
      field.data = new Uint8ClampedArray(4 * width * height);
      inv = new Float64Array(width * height);
      previousX = undefined;
    }
    if (fx !== previousX || fy !== previousY) {
      for (let y = 0; y < height; y++) {
        const v = (height / 2 - y - 0.5) / fy;
        for (let x = 0; x < width; x++) {
          const u = (x + 0.5 - width / 2) / fx;
          inv[y * width + x] = perspective ? 1 / Math.sqrt(1 + u * u + v * v) : 1;
        }
      }
      previousX = fx;
      previousY = fy;
    }
    const { power } = field;
    power.fill(0);
    visible.length = 0;
    let radii = 0, buds = 0;
    for (let i = 0; i < count; i++) {
      const { position, distance: radius, userData } = lamps[i];
      if (userData.slot >= 0) {
        radii += radius;
        buds++;
      }
      center.copy(position).applyMatrix4(camera.matrixWorldInverse);
      const x = center.x, y = center.y, z = -center.z;
      if (z + radius <= camera.near || z - radius >= camera.far) continue;
      const scale = perspective ? 1 / Math.max(camera.near, z) : 1;
      const u = x * scale, v = y * scale;
      // Bound every tangent ray, including lamps with offscreen centers.
      const pad = perspective ? radius / Math.max(0, z - radius) : radius;
      const dx = perspective ? pad * Math.sqrt(1 + u * u) : pad;
      const dy = perspective ? pad * Math.sqrt(1 + v * v) : pad;
      const left = Math.max(0, Math.floor(width / 2 + (u - dx) * fx));
      const right = Math.min(width, Math.ceil(width / 2 + (u + dx) * fx));
      const top = Math.max(0, Math.floor(height / 2 - (v + dy) * fy));
      const bottom = Math.min(height, Math.ceil(height / 2 - (v - dy) * fy));
      if (left >= right || top >= bottom) continue;
      const a = pool[visible.length] ??= {};
      Object.assign(a, { x, y, z, radius, wave: userData.wave, left, right, top, bottom });
      visible.push(a);
    }
    // Sweep projected bounds. Diagonal terms include every light. For
    // each unordered pair the cross term is 2 Re(A_i conj(A_j)), even
    // in a region where many other sources are present.
    visible.sort((a, b) => a.left - b.left);
    for (let i = 0; i < visible.length; i++) {
      const a = visible[i];
      for (let j = i; j < visible.length; j++) {
        const b = visible[j];
        if (b.left >= a.right) break;
        if (a.top >= b.bottom || b.top >= a.bottom) continue;
        if ((a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2 >= (a.radius + b.radius) ** 2) continue;
        const same = a.x === b.x && a.y === b.y && a.z === b.z && a.radius === b.radius;
        const factor = (i === j ? 1 : 2) * isotropic;
        const A = a.wave, B = b.wave;
        const rr = factor * (A[0] * B[0] + A[1] * B[1]), ri = factor * (A[1] * B[0] - A[0] * B[1]);
        const gr = factor * (A[2] * B[2] + A[3] * B[3]), gi = factor * (A[3] * B[2] - A[2] * B[3]);
        const br = factor * (A[4] * B[4] + A[5] * B[5]), bi = factor * (A[5] * B[4] - A[4] * B[5]);
        const right = Math.min(a.right, b.right), bottom = Math.min(a.bottom, b.bottom);
        const ia = 1 / a.radius, ib = 1 / b.radius;
        const clipped = a.z - a.radius < camera.near || a.z + a.radius > camera.far ||
          b.z - b.radius < camera.near || b.z + b.radius > camera.far;
        for (let y = Math.max(a.top, b.top); y < bottom; y++) {
          const v = (height / 2 - y - 0.5) / fy;
          const ay = a.y - v * (perspective ? a.z : 1), by = b.y - v * (perspective ? b.z : 1);
          for (let x = b.left; x < right; x++) {
            const u = (x + 0.5 - width / 2) / fx, p = y * width + x;
            const ax = a.x - u * (perspective ? a.z : 1);
            const qa = (ax * ax + ay * ay - (perspective ? ((u * ax + v * ay) * inv[p]) ** 2 : 0)) * ia * ia;
            if (qa >= 1) continue;
            let re, im;
            if (same && !clipped) {
              re = a.radius * lookup(chord, qa * bins);
              im = 0;
            } else {
              const bx = b.x - u * (perspective ? b.z : 1);
              const qb = (bx * bx + by * by - (perspective ? ((u * bx + v * by) * inv[p]) ** 2 : 0)) * ib * ib;
              if (qb >= 1) continue;
              const za = perspective ? (a.x * u + a.y * v + a.z) * inv[p] : a.z;
              const zb = perspective ? (b.x * u + b.y * v + b.z) * inv[p] : b.z;
              const ha = a.radius * Math.sqrt(1 - qa), hb = b.radius * Math.sqrt(1 - qb);
              const lo = Math.max(za - ha, zb - hb, camera.near / inv[p]);
              const hi = Math.min(za + ha, zb + hb, camera.far / inv[p]);
              if (lo >= hi) continue;
              product(integral, lo, hi, za, qa, ia, zb, qb, ib);
              re = integral[0];
              im = integral[1];
            }
            power[3 * p] += re * rr - im * ri;
            power[3 * p + 1] += re * gr - im * gi;
            power[3 * p + 2] += re * br - im * bi;
          }
        }
      }
    }
    // Numerical quadrature can leave a tiny negative residual at a null.
    for (let j = 0; j < power.length; j++) if (power[j] < 0) power[j] = 0;
    display(field, dark, isotropic * chord[0] * (buds ? radii / buds : 1));
    return field;
  };
}

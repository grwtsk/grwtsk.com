import { createKernel } from './kernels.js';

// One batch for the full corner lattice. Retain a transferable Float32
// result for the renderer, independent of the solver's linear memory.
function lensKernel(field, data, factor) {
  const length = 16 + 3 * 4096;
  const wasm = createKernel('history', length * 8 + data.byteLength);
  if (!wasm) return;
  const state = new Float64Array(wasm.memory.buffer, wasm.base, length);
  const result = new Float32Array(wasm.memory.buffer, wasm.base + state.byteLength, data.length);
  return (m, ortho, axis) => {
    state.set(m);
    for (let k = 0; k < 3; k++) state.set(field.acceleration[k], 16 + k * 4096);
    result.fill(0);
    wasm.exports.lens(wasm.base, ortho, axis, field.spacing, field.width / 2, factor);
    data.set(result);
    return data;
  };
}

// In the Born approximation the unperturbed ray runs from the source x
// toward the eye along the unit vector n. With g = -grad Phi, the apparent
// displacement in the source plane is -2/c² times the integral of
// t (g - n (g · n)) dt. The lever arm t is measured from the source.
// See Bartelmann & Maturi, https://www.scholarpedia.org/article/Weak_gravitational_lensing
export function createLens(field, lightSpeed) {
  if (!(lightSpeed > 0) || !Number.isFinite(lightSpeed))
    throw new RangeError('Expected positive finite model light speed');
  const { cells, width, spacing } = field;
  const side = cells + 1, radius = width / 2;
  const data = new Float32Array(4 * side ** 3);
  const g = [0, 0, 0], factor = -2 / (lightSpeed * lightSpeed);
  const fast = cells === 16 && field.acceleration && lensKernel(field, data, factor);

  // Trace through only the observed box. The periodic gravity solve
  // supplies boundary conditions, not additional foreground copies.
  const exit = (x, n) => n > 0 ? (radius - x) / n : n < 0 ? (-radius - x) / n : Infinity;
  function update(camera) {
    if (field.mass === 0 || field.strength === 0) return data.fill(0);
    camera.updateWorldMatrix(true, false);
    const m = camera.matrixWorld.elements;
    const ortho = camera.isOrthographicCamera;
    const axis = 1 / Math.hypot(m[8], m[9], m[10]);
    if (fast) return fast(m, ortho, axis);
    data.fill(0);
    let at = 0;
    for (let k = 0; k < side; k++) {
      const z = k * spacing - radius;
      for (let j = 0; j < side; j++) {
        const y = j * spacing - radius;
        for (let i = 0; i < side; i++, at += 4) {
          const x = i * spacing - radius;
          const dx = m[12] - x, dy = m[13] - y, dz = m[14] - z;
          const d = ortho ? (dx * m[8] + dy * m[9] + dz * m[10]) * axis
            : Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (d <= 0) continue;
          const nx = ortho ? m[8] * axis : dx / d;
          const ny = ortho ? m[9] * axis : dy / d;
          const nz = ortho ? m[10] * axis : dz / d;
          const limit = Math.min(d, exit(x, nx), exit(y, ny), exit(z, nz));
          if (limit <= 0) continue;
          // Fixed mesh-length intervals and a partial final one make the
          // quadrature continuous as the camera rotates past cell faces.
          let a = 0, b = 0, c = 0;
          for (let t = 0; t < limit; t += spacing) {
            const h = Math.min(spacing, limit - t), mid = t + h / 2;
            field.sample(x + nx * mid, y + ny * mid, z + nz * mid, g);
            const weight = h * mid;
            a += weight * g[0];
            b += weight * g[1];
            c += weight * g[2];
          }
          const along = a * nx + b * ny + c * nz;
          data[at] = factor * (a - nx * along);
          data[at + 1] = factor * (b - ny * along);
          data[at + 2] = factor * (c - nz * along);
        }
      }
    }
    return data;
  }

  // Corner samples in x-fastest texture order. Interpolate identically
  // for contact, picking and the Canvas projection, clamping at the box.
  const index = x => Math.max(0, Math.min(cells, (x + radius) / spacing));
  const row = 4 * side, plane = row * side;
  function offset(x, y, z, out) {
    x = index(x);
    y = index(y);
    z = index(z);
    const i = Math.min(cells - 1, Math.floor(x)), j = Math.min(cells - 1, Math.floor(y));
    const k = Math.min(cells - 1, Math.floor(z));
    const fx = x - i, fy = y - j, fz = z - k;
    const base = 4 * i + row * j + plane * k;
    for (let channel = 0; channel < 3; channel++) {
      const a = base + channel, b = a + row, c = a + plane, d = c + row;
      const p = data[a] + fx * (data[a + 4] - data[a]);
      const q = data[b] + fx * (data[b + 4] - data[b]);
      const r = data[c] + fx * (data[c + 4] - data[c]);
      const s = data[d] + fx * (data[d + 4] - data[d]);
      out[channel] = (1 - fz) * (p + fy * (q - p)) + fz * (r + fy * (s - r));
    }
    return out;
  }
  return { update, offset, data, side, width };
}

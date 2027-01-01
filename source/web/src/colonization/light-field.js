import { createKernel } from './kernels.js';

// Finite-source inverse-square spreading, tapered to zero at R = 2r.
// Choose the softening length so the measured radius r remains exactly
// half power: (1 - 1/16)^2 / (1 + B/4) = 1/2. q is squared distance / R².
export function amplitude(q) {
  return q < 1 ? (1 - q * q) / Math.sqrt(1 + (97 / 32) * q) : 0;
}

// Copy the active range only. The WebAssembly grid evaluates all sources
// in one call and overwrites the input positions with their detected RGB.
export function receivers() {
  const kernel = createKernel('receivers', 0);
  let heads, next, sums;
  return function illuminate(points, lamps, count, buds) {
    const { position, radiance } = points.attributes;
    const { start, count: visible } = points.drawRange;
    const rgb = radiance.array, xyz = position.array;
    rgb.fill(0);
    radiance.needsUpdate = true;
    if (!count || !visible) return;
    const end = start + visible;
    if (kernel && xyz instanceof Float32Array && rgb instanceof Float32Array) {
      const { memory, base } = kernel;
      // Packed lamps, receiver scratch, then the 32³ grid's prefix table.
      const bytes = base + 88 * count + 104 * visible + 4 * (32 ** 3 + 1);
      if (bytes > memory.buffer.byteLength) memory.grow(Math.ceil((bytes - memory.buffer.byteLength) / 65536));
      const sources = new Float64Array(memory.buffer, base, 11 * count);
      for (let i = 0; i < count; i++) {
        const { position, distance, userData } = lamps[i], j = 11 * i;
        sources[j] = position.x;
        sources[j + 1] = position.y;
        sources[j + 2] = position.z;
        sources[j + 3] = distance;
        sources[j + 4] = buds ? userData.slot - start : -1;
        // Each source has three fixed complex channels. Pack them with
        // the coordinates to avoid one typed-array call per lamp.
        const wave = userData.wave;
        sources[j + 5] = wave[0];
        sources[j + 6] = wave[1];
        sources[j + 7] = wave[2];
        sources[j + 8] = wave[3];
        sources[j + 9] = wave[4];
        sources[j + 10] = wave[5];
      }
      const positions = new Float32Array(memory.buffer, base + sources.byteLength, 3 * visible);
      positions.set(xyz.subarray(3 * start, 3 * end));
      kernel.exports.receive(base, count, visible, buds);
      rgb.set(positions, 3 * start);
      return;
    }
    // Compatibility path for hosts without Wasm and non-renderer buffers.
    const side = Math.ceil(Math.cbrt(visible)), size = side ** 3;
    if (!heads || heads.length < size) heads = new Int32Array(size);
    if (!next || next.length < position.count) {
      next = new Int32Array(position.count);
      sums = new Float64Array(6 * position.count);
    }
    heads.fill(-1, 0, size);
    sums.fill(0, 6 * start, 6 * end);
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let j = start * 3; j < end * 3; j += 3) {
      x0 = Math.min(x0, xyz[j]);
      y0 = Math.min(y0, xyz[j + 1]);
      z0 = Math.min(z0, xyz[j + 2]);
      x1 = Math.max(x1, xyz[j]);
      y1 = Math.max(y1, xyz[j + 1]);
      z1 = Math.max(z1, xyz[j + 2]);
    }
    const extent = Math.max(x1 - x0, y1 - y0, z1 - z0);
    const scale = extent ? side / extent : 0;
    const index = d => Math.min(side - 1, Math.max(0, Math.floor(d * scale)));
    for (let i = start; i < end; i++) {
      const j = 3 * i;
      const key = (index(xyz[j] - x0) * side + index(xyz[j + 1] - y0)) * side + index(xyz[j + 2] - z0);
      next[i] = heads[key];
      heads[key] = i;
    }
    for (let i = 0; i < count; i++) {
      const { position: p, distance, userData } = lamps[i];
      if (p.x + distance < x0 || p.x - distance > x1 ||
          p.y + distance < y0 || p.y - distance > y1 ||
          p.z + distance < z0 || p.z - distance > z1) continue;
      const { wave } = userData, self = buds ? userData.slot : -1;
      const x = p.x - x0, y = p.y - y0, z = p.z - z0;
      const a1 = index(x + distance), b1 = index(y + distance), c1 = index(z + distance);
      const a0 = index(x - distance), b0 = index(y - distance), c0 = index(z - distance);
      const limit = distance * distance;
      for (let a = a0; a <= a1; a++)
        for (let b = b0; b <= b1; b++)
          for (let c = c0; c <= c1; c++) {
            for (let k = heads[(a * side + b) * side + c]; k >= 0; k = next[k]) {
              if (k === self) continue;
              const j = 3 * k;
              const d2 = (xyz[j] - p.x) ** 2 + (xyz[j + 1] - p.y) ** 2 + (xyz[j + 2] - p.z) ** 2;
              if (d2 >= limit) continue;
              // The measured inverse coherence length gives k = 1/r.
              const q = d2 / limit, t = Math.sqrt(q), envelope = amplitude(q);
              const re = envelope * Math.cos(2 * t), im = envelope * Math.sin(2 * t);
              for (let q = 0; q < 6; q += 2) {
                sums[2 * j + q] += re * wave[q] - im * wave[q + 1];
                sums[2 * j + q + 1] += im * wave[q] + re * wave[q + 1];
              }
            }
          }
    }
    // Detect power only after all signed waves have met at the receiver.
    for (let j = 3 * start; j < 3 * end; j++)
      rgb[j] = sums[2 * j] ** 2 + sums[2 * j + 1] ** 2;
  };
}

import { createKernel } from './kernels.js';

// A term is two vec4s: xyz, separation, two original lamp indices and
// two zeros. Dense xyz is the fraction inside a cell. Exterior xyz is the
// signed position on the scaled world lattice. All views remain valid
// until the next call, so upload them before reusing this enumerator.
export function gpuPairs() {
  const kernel = createKernel('lighting', 0);
  if (!kernel?.exports.gpu_pairs) return () => null;
  const { base, exports, memory } = kernel;

  function reserve(end) {
    if (end > 2 ** 32) return false;
    const pages = Math.ceil((end - memory.buffer.byteLength) / 65536);
    if (pages <= 0) return true;
    try {
      memory.grow(pages);
      return true;
    } catch (error) {
      if (error instanceof RangeError) return false;
      throw error;
    }
  }

  return function pairs(lamps, count, lattice) {
    if (!lattice || !Number.isInteger(count) || count < 0 || count > lamps.length || count > 2 ** 24) return null;
    const { nx, ny, nz, ox, oy, oz, pad, scale } = lattice;
    if (![nx, ny, nz].every(n => Number.isInteger(n) && n > 0) ||
        ![ox, oy, oz].every(Number.isSafeInteger) ||
        !Number.isFinite(pad) || pad < 0 || !Number.isFinite(scale) || scale <= 0) return null;
    const cells = nx * ny * nz;
    // A wasm32 Rust slice must fit in a signed 32-bit byte count.
    if (4 * (cells + 1) >= 2 ** 31) return null;
    // Same ten-double Lamp as integrate(), with the original index in
    // the unused wave field. The sweep has four 64-bin tables of u64s.
    const prefix = base + 80 * count + 8 * 4 * 64 * Math.ceil(count / 64);
    const scratch = prefix + 4 * (cells + 1);
    if (!reserve(scratch + 64 * count)) return null;
    const packed = new Float64Array(memory.buffer, base, 10 * count);
    for (let i = 0; i < count; i++) {
      const { position: p, distance } = lamps[i];
      if (!(distance > 0) || !Number.isFinite(Math.fround(2 * distance)) ||
          !Number.isFinite(Math.fround(scale * Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z))))) return null;
      const j = 10 * i;
      packed[j] = p.x;
      packed[j + 1] = p.y;
      packed[j + 2] = p.z;
      packed[j + 3] = distance;
      packed[j + 4] = i;
    }
    // The first sweep counts every term even when the output is too
    // small. Retain the sorted lamps across growth and retry once with
    // enough room for both staging and the stable counting sort.
    for (;;) {
      const capacity = Math.floor((memory.buffer.byteLength - scratch) / 64);
      const used = exports.gpu_pairs(base, count, scale, nx, ny, nz, ox, oy, oz, pad, capacity) >>> 0;
      if (used > capacity) {
        if (!reserve(scratch + 64 * Math.max(used, 2 * capacity))) return null;
        continue;
      }
      const starts = new Uint32Array(memory.buffer, prefix, cells + 1);
      const first = starts[cells], output = scratch + 32 * capacity;
      const dense = new Float32Array(memory.buffer, output, 8 * first);
      const outer = new Float32Array(memory.buffer, output + 32 * first, 8 * (used - first));
      return { dense, outer, starts };
    }
  };
}

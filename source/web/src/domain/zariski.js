// Keep iteration order and de-duplicate supplied labels. Rust evaluates
// V(n) and D(n) on each finite window. No primality search occurs here.
export function zariski(wasm) {
  function project(n, points, open) {
    if (!Number.isSafeInteger(n)) throw new RangeError('Invalid generator');
    const labels = [...new Set(points)];
    if (labels.some((p) => !Number.isSafeInteger(p) || p < 2))
      throw new RangeError('Invalid closed-point label');
    const offset = wasm.labels_ptr(),
      length = wasm.labels_len();
    const buffer = new Float64Array(wasm.memory.buffer, offset, length);
    const result = [];
    for (let i = 0; i < labels.length; i += buffer.length) {
      const chunk = labels.slice(i, i + buffer.length);
      buffer.set(chunk);
      const used = wasm.project(n, chunk.length, open);
      if (used < 0) throw new RangeError('Invalid affine window');
      for (let j = 0; j < used; j++) result.push(buffer[j]);
    }
    return result;
  }
  return {
    zeroLocus: (n, points) => project(n, points, false),
    principalOpen: (n, points) => project(n, points, true),
  };
}

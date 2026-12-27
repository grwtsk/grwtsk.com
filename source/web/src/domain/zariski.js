// A caller chooses the window. Include 0 for the generic point or omit it
// to restrict to closed points. Rust validates primality before computing
// either projection. Labels are deduplicated once across all chunks.
export function zariski(wasm) {
  function project(n, points, open) {
    if (!Number.isSafeInteger(n)) throw new RangeError('Invalid generator');
    const labels = [...new Set(points)];
    if (labels.some((p) => !Number.isSafeInteger(p)))
      throw new RangeError('Point labels must be safe integers');
    const offset = wasm.labels_ptr(),
      length = wasm.labels_len();
    const buffer = new Float64Array(wasm.memory.buffer, offset, length);
    const result = [];
    for (let i = 0; i < labels.length; i += buffer.length) {
      const chunk = labels.slice(i, i + buffer.length);
      buffer.set(chunk);
      const used = wasm.project(n, chunk.length, open);
      if (used < 0) throw new RangeError('A point must be 0 or a positive prime');
      for (let j = 0; j < used; j++) result.push(buffer[j]);
    }
    return result;
  }
  return {
    zeroLocus: (n, points) => project(n, points, false),
    principalOpen: (n, points) => project(n, points, true),
  };
}

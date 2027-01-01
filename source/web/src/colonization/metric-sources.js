import { fluidStep } from './dynamics.js';
import { createKernel } from './kernels.js';

// A linked history lives in linear memory. Retain offsets, not typed
// views, so variable substeps can grow the history without copying past
// clouds on every solve. The kernel visits the newest cloud first.
function delayedMass(field, curves, limit, current) {
  const n = curves.length, past = [], free = [];
  const tableAt = 4097 + n, rows = (limit + 1) * n;
  const stride = 16 + 8 * n * 12;
  const wasm = createKernel('history', 8 * (tableAt + rows) + stride);
  if (!wasm) return;
  const { memory, base } = wasm;
  const table = new Float64Array(memory.buffer, base + tableAt * 8, rows);
  for (let k = 0; k <= limit; k++) for (let b = 0; b < n; b++) {
    const row = curves[b];
    table[k * n + b] = row[Math.min(k, row.length - 1)];
  }
  let top = base + 8 * (tableAt + rows);
  function allocate() {
    const at = top;
    top += stride;
    if (top > memory.buffer.byteLength) memory.grow(Math.ceil((top - memory.buffer.byteLength) / 65536));
    return at;
  }
  return (dt, out) => {
    if (dt === Infinity) while (past.length) free.push(past.pop());
    const at = free.pop() ?? allocate(), count = current.count;
    const header = new Uint32Array(memory.buffer, at, 2);
    header[0] = past.at(-1) ?? 0;
    header[1] = count;
    new Float64Array(memory.buffer, at + 8, 1)[0] = dt / fluidStep;
    new Int32Array(memory.buffer, at + 16, 8 * count).set(current.indices.subarray(0, 8 * count));
    new Float64Array(memory.buffer, at + 16 + 32 * n, 8 * count).set(current.values.subarray(0, 8 * count));
    past.push(at);
    const used = wasm.exports.history(base, n, limit, at, field.spacing ** 3);
    if (past.length > used) {
      while (past.length > used) free.push(past.shift());
      // Cut the link to recycled memory at the oldest retained frame.
      new Uint32Array(memory.buffer, past[0], 1)[0] = 0;
    }
    const density = new Float64Array(memory.buffer, base, 4096);
    const mass = new Float64Array(memory.buffer, base + 4096 * 8, 1)[0];
    field.solvePotential(density, mass, out);
    return mass;
  };
}

// Store one sparse cloud per bud. Positions, masses and reveal fractions
// must all travel with the source through its own delay distribution.
export function metricSources(field, curves) {
  const n = curves.length, size = n * 8, past = [], free = [];
  const density = new Float64Array(field.density.length);
  const cumulative = new Float64Array(n);
  const limit = curves.reduce((end, row) => Math.max(end, row.length - 1), 0);
  const frame = () => ({ indices: new Int32Array(size), values: new Float64Array(size), count: 0 });
  const current = frame();
  const begin = () => { current.count = 0; };
  function store(indices, weights, mass) {
    const offset = 8 * current.count++;
    if (offset >= size) throw new RangeError('Unexpected bud mass');
    for (let i = 0; i < 8; i++) {
      current.indices[offset + i] = indices[i];
      current.values[offset + i] = weights[i] * mass;
    }
  }

  // Integrate each response across the actual substep, interpolating
  // in solver time units. Empty frames still consume age for every bud.
  // Infinite span gives a stationary initial history on mount and reset.
  function solve(dt, out) {
    if (dt === Infinity) while (past.length) free.push(past.pop());
    const snapshot = free.pop() ?? frame();
    snapshot.count = current.count;
    snapshot.span = dt / fluidStep;
    snapshot.indices.set(current.indices.subarray(0, current.count * 8));
    snapshot.values.set(current.values.subarray(0, current.count * 8));
    past.push(snapshot);
    density.fill(0);
    cumulative.fill(0);
    let age = 0;
    for (let j = past.length - 1; j >= 0; j--) {
      const { span, count, indices, values } = past[j];
      age += span;
      const k = Math.floor(age), fraction = age - k;
      for (let b = 0; b < n; b++) {
        const row = curves[b], end = row.length - 1;
        const next = k >= end ? row[end] : row[k] + fraction * (row[k + 1] - row[k]);
        const weight = next - cumulative[b];
        cumulative[b] = next;
        if (b >= count || weight <= 0) continue;
        for (let i = 8 * b; i < 8 * b + 8; i++) density[indices[i]] += weight * values[i];
      }
      if (age >= limit) {
        while (j-- > 0) free.push(past.shift());
        break;
      }
    }
    let mass = 0;
    const volume = field.spacing ** 3;
    for (let i = 0; i < density.length; i++) {
      mass += density[i];
      density[i] /= volume;
    }
    field.solvePotential(density, mass, out);
    return mass;
  }
  const fast = field.cells === 16 && n && delayedMass(field, curves, limit, current);
  return { begin, store, cloud: fast && field.clouds?.(n, current), solve: fast || solve };
}

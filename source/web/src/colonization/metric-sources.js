import { fluidStep } from './dynamics.js';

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
  return { begin, store, solve };
}

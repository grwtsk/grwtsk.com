import { referenceTime, fluidStep } from './dynamics.js';
import { pairSlot } from './space.js';

// A bud inherits exactly the shared zeros of its terminal contacts.
// The undirected pair numbers refer to the same rows as the light pass.
function contactKey(columns, votes) {
  const pairs = new Set();
  for (const { label, partner } of votes) {
    const i = columns.get(label), j = columns.get(partner);
    if (i === undefined || j === undefined || i === j) throw new RangeError('Invalid bud contact');
    pairs.add(pairSlot(i, j));
  }
  if (!pairs.size) throw new RangeError('Missing terminal contacts');
  return Array.from(pairs).sort((a, b) => a - b);
}

function union(rows) {
  if (rows.length === 1) return rows[0];
  const merged = new Float64Array(rows.reduce((n, row) => n + row.length, 0));
  let end = 0;
  for (const row of rows) { merged.set(row, end); end += row.length; }
  merged.sort();
  let length = 0;
  for (const t of merged) if (!length || merged[length - 1] !== t) merged[length++] = t;
  return merged.subarray(0, length);
}

const unfold = t => {
  const x = t / (2 * Math.PI);
  return x * (Math.log(x) - 1);
};

// Keep the absolute complex source alongside the delay curve. Only
// differences of phases survive in the adjacent-pair power below.
const phases = new WeakMap();
export function responsePhase(curve) {
  return phases.get(curve);
}

// An adjacent pair contributes |exp(iγ) + exp(iγ′)|²/2 in units
// of incoherent power. Measure each gap against this bud's own mean.
// Integrate the power in time cells of the flow solver, including the
// entire tail. The endpoint retains the bud's mean coherent power.
export function budResponse(heights) {
  const n = heights.length - 1;
  if (n < 1) throw new RangeError('Expected at least two shared zeros');
  let previous = unfold(heights[0]);
  let re = Math.cos(heights[0]), im = Math.sin(heights[0]);
  const mean = (unfold(heights[n]) - previous) / n;
  const bins = [0];
  for (let i = 1; i <= n; i++) {
    const current = unfold(heights[i]);
    const delay = (current - previous) / mean * referenceTime / fluidStep;
    if (!(current > previous && Number.isFinite(delay))) throw new RangeError('Invalid local zero spacing');
    const cell = Math.ceil(delay);
    while (bins.length <= cell) bins.push(0);
    bins[cell] += 1 + Math.cos(heights[i] - heights[i - 1]);
    re += Math.cos(heights[i]);
    im += Math.sin(heights[i]);
    previous = current;
  }
  let sum = 0;
  const curve = Float32Array.from(bins, value => (sum += value) / n);
  // Use the same unit incoherent power as the light at its source.
  const norm = Math.sqrt(heights.length);
  phases.set(curve, [re / norm, im / norm]);
  return curve;
}

// Build side. Reciprocal contacts with exactly the same zero set can
// share an immutable table. Their positions and mass histories stay separate.
export function projectResponses(primes, rows, trace) {
  const columns = new Map(primes.map(([p], i) => [p, i]));
  const parents = new Set(trace.nodes.map(n => n.parent));
  const unique = new Map();
  for (let i = trace.roots; i < trace.nodes.length; i++) {
    if (parents.has(i)) continue;
    const pairs = contactKey(columns, trace.votes[i]);
    unique.set(pairs.join(), pairs);
  }
  const data = [];
  let gaps = 0, longest = 0, min = Infinity, max = 0;
  for (const pairs of unique.values()) {
    const heights = union(pairs.map(i => rows[i]));
    const curve = budResponse(heights);
    gaps += heights.length - 1;
    longest = Math.max(longest, curve.length - 1);
    min = Math.min(min, curve.at(-1));
    max = Math.max(max, curve.at(-1));
    data.push(pairs.length, ...pairs, curve.length);
    for (const value of curve) data.push(value);
    data.push(...responsePhase(curve));
  }
  const bytes = new Uint8Array(data.length * 4), view = new DataView(bytes.buffer);
  data.forEach((value, i) => view.setFloat32(i * 4, value, true));
  return { bytes, profiles: unique.size, gaps, min, max, longest };
}

// Resolve by the contact set, independently of node or birth order.
export function budResponses(primes, packed) {
  const columns = new Map(primes.map(([p], i) => [p, i]));
  const bytes = Uint8Array.from(atob(packed), c => c.charCodeAt(0));
  const view = new DataView(bytes.buffer), curves = new Map();
  let pos = 0;
  function read() {
    const value = view.getFloat32(pos, true);
    pos += 4;
    return value;
  }
  function count() {
    const size = read();
    if (!Number.isSafeInteger(size) || size <= 0 || size * 4 > bytes.length - pos)
      throw new RangeError('Invalid response size');
    return size;
  }
  while (pos < bytes.length) {
    const key = Array.from({ length: count() }, read).join();
    const values = Float32Array.from({ length: count() }, read);
    const phase = [read(), read()];
    if (!phase.every(Number.isFinite) || curves.has(key) || values.length < 2 || values[0] !== 0 ||
        !values.every((v, i) => v <= 2 && (!i || v >= values[i - 1])))
      throw new RangeError('Invalid spectral response');
    phases.set(values, phase);
    curves.set(key, values);
  }
  return votes => {
    const curve = curves.get(contactKey(columns, votes).join());
    if (!curve) throw new RangeError('Missing local spectrum');
    return curve;
  };
}

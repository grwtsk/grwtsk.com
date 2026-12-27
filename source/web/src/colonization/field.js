import { k0 } from '../k-theory/k0.js';
import { selectState } from '../k-theory/selection.js';
import { decodePrefix } from '../domain/spectral-prefix.js';
import { channelRanges, collisionColors } from './collisions.js';

export function prefixState(bytes) {
  const frames = decodePrefix(bytes).map(height => [height]);
  return selectState({ frames, limit: 97, count: 5, precision: 15 });
}

// Radical inverse in base b. Three coprime bases give a deterministic
// equal-volume sampling of the ball without a planted skeleton.
function inverse(i, b) {
  let x = 0, place = 1 / b;
  while (i) {
    x += (i % b) * place;
    place /= b;
    i = Math.floor(i / b);
  }
  return x;
}

export const influence = 0.3;

export function sourceY(height, first, last) {
  return -1 + 0.25 * (height - first) / (last - first || 1);
}

// The build and the browser use the same deterministic target coordinates.
export function* sampleSectors(terms, samples) {
  if (!Number.isInteger(samples) || samples < 1 || samples > 50000)
    throw new RangeError('Invalid sample budget');
  const mass = terms.reduce((s, [, n]) => s + BigInt(n), 0n);
  const ratio = n => Number((n << 53n) / mass) / 2 ** 53;
  let cumulative = 0n, start = 0;
  for (const [p, n] of terms) {
    // Sample quotas use integer division, while the angular boundaries
    // depend on class mass alone, independent of the sampling budget.
    const angleStart = ratio(cumulative), span = ratio(BigInt(n));
    cumulative += BigInt(n);
    const end = Number((BigInt(samples) * cumulative) / mass);
    for (let j = 1; j <= end - start; j++) {
      const r = Math.cbrt(inverse(start + j, 2));
      const y = 2 * inverse(start + j, 3) - 1;
      const angle = 2 * Math.PI * (angleStart + span * inverse(j, 5));
      const h = r * Math.sqrt(1 - y * y);
      yield { position: [h * Math.cos(angle), r * y, h * Math.sin(angle)], label: p };
    }
    start = end;
  }
}

function attachVotes(terms, samples, contributions) {
  let collisions = 0;
  for (const [p] of terms) {
    const stats = contributions.get(p);
    if (!stats) throw new RangeError('Missing point observation');
    // Count every pair of selecting zeros, including roots that will
    // never win an initial target. Each root has m-1 such neighbours.
    const m = stats.multiplicity ?? stats.eligible.length;
    const { color } = stats;
    const mass = m * (m - 1) / 2;
    if (!Array.isArray(color) || color.length !== 3 ||
        !color.every(n => Number.isSafeInteger(n) && n >= 0) ||
        color[0] + color[1] + color[2] !== mass)
      throw new RangeError('Invalid collision counts');
    collisions += mass;
    stats.weight = m * (1 + stats.sum / m);
    if (!(stats.weight > 0)) throw new RangeError('A target needs a positive weight');
  }
  const attractors = Array.from(sampleSectors(terms, samples), point => {
    const { weight, eligible, color } = contributions.get(point.label);
    return { ...point, weight, eligible, color };
  });
  const colorRange = channelRanges(terms.map(([p]) => contributions.get(p).color));
  return { attractors, collisions, colorRange };
}

function bankField(state) {
  const { first, last, samples, primes, roots } = state;
  const contributions = new Map(primes.map(([p, multiplicity, sum, color]) =>
    [p, { multiplicity, sum, color, eligible: [] }]));
  for (const [index, row] of roots.entries())
    for (const p of row.slice(2)) contributions.get(p).eligible.push(index);
  const heights = roots.map(row => row[1]);
  return {
    ...attachVotes(primes, samples, contributions),
    roots: heights.map(h => [0, sourceY(h, first, last), 0]), heights,
    sourceRanks: roots.map(row => row[0]), ordinates: state.ordinates,
    // Use one common conversion from vote mass to screen area. Keep the
    // original weights for the solver and all branch sums.
    weightUnit: state.ordinates * state.count / primes.length,
    influence, kill: 0.05, step: 0.032, maxSteps: 320, maxNodes: 65000,
  };
}

export function treeField(state, { samples = state.samples ?? 3800 } = {}) {
  if (state.ordinates !== undefined) {
    if (samples !== state.samples) throw new RangeError('Reproject the bank for a new sample budget');
    return bankField(state);
  }
  const terms = k0(state.total);
  if (!terms.length || terms.some(([, n]) => BigInt(n) < 0n))
    throw new RangeError('Expected a nonempty effective class');
  const contributions = new Map();
  const columns = new Map(terms.map(([p], i) => [p, i]));
  const rows = [];
  for (const [root, { weights }] of state.frames.entries()) {
    rows.push(weights.map(({ p }) => columns.get(p)));
    for (const { p, weight } of weights) {
      if (typeof weight !== 'string' || !weight.trim() || !(Math.abs(Number(weight)) <= 1)) throw new RangeError('Invalid observation');
      const stats = contributions.get(p) ?? { sum: 0, eligible: [] };
      stats.sum += Number(weight);
      stats.eligible.push(root);
      contributions.set(p, stats);
    }
  }
  const colors = collisionColors(terms.length, rows);
  for (const [p, stats] of contributions) stats.color = colors[columns.get(p)];
  const heights = state.frames.map(({ heights }, i) => Number(heights?.[0] ?? i));
  const first = Math.min(...heights), last = Math.max(...heights);
  const roots = heights.map(h => [0, sourceY(h, first, last), 0]);
  return { ...attachVotes(terms, samples, contributions), roots, heights,
    influence, kill: 0.05, step: 0.032, maxSteps: 160, maxNodes: 12000 };
}

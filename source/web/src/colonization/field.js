import { k0 } from '../k-theory/k0.js';
import { channelRanges, collisionColors } from './collisions.js';
import { circlePoint, referenceRadius } from './circle.js';
import { collisionGroups } from './groups.js';
import { collisionTargets, countLinks, pairsOf, influence } from './space.js';

function decodeSupport({ base, bits, data }, width) {
  const bytes = atob(data);
  const size = pairsOf(width);
  if (!Number.isInteger(base) || base < 0 || !Number.isInteger(bits) || bits < 0 || bits > 32 ||
      bytes.length !== Math.ceil(size * bits / 8)) throw new RangeError('Invalid pair table');
  const support = new Uint32Array(size);
  const radix = 2 ** bits;
  let word = 0, used = 0, index = 0;
  for (let i = 0; i < support.length; i++) {
    while (used < bits) {
      word += bytes.charCodeAt(index++) * 2 ** used;
      used += 8;
    }
    support[i] = base + word % radix;
    word = Math.floor(word / radix);
    used -= bits;
  }
  return support;
}

function decodeIncidence({ ordinates, primes, groups, incidence }) {
  if (!Array.isArray(groups) || !groups.length || typeof incidence !== 'string')
    throw new RangeError('Invalid root groups');
  let previous = -1, total = 0;
  for (const group of groups) {
    if (!Array.isArray(group) || group.length !== 2) throw new RangeError('Invalid root group');
    const [score, size] = group;
    if (!Number.isSafeInteger(score) || score <= previous || score >= ordinates ||
        !Number.isSafeInteger(size) || size < 1) throw new RangeError('Invalid root group');
    previous = score;
    total += size;
  }
  if (total !== ordinates) throw new RangeError('Invalid root group sizes');
  const order = groups.length;
  const bytes = atob(incidence);
  if (bytes.length !== Math.ceil(order * primes.length / 8))
    throw new RangeError('Invalid root incidence table');
  return Array.from({ length: order }, (_, i) => primes.flatMap(([p], j) => {
    const bit = i * primes.length + j;
    return bytes.charCodeAt(bit >>> 3) & (1 << (bit & 7)) ? [p] : [];
  }));
}

function decodeAxes(axes, count) {
  const bytes = Uint8Array.from(atob(axes), c => c.charCodeAt(0));
  if (bytes.length !== 16 * count) throw new RangeError('Invalid root axes');
  const data = new DataView(bytes.buffer);
  return Array.from({ length: count }, (_, i) => {
    const x = data.getFloat64(16 * i, true), y = data.getFloat64(16 * i + 8, true);
    if (!(Math.abs(Math.hypot(x, y) - 1) < 1e-12)) throw new RangeError('Invalid root direction');
    return [referenceRadius * x, referenceRadius * y, 0];
  });
}

function fromContacts({ primes, ordinates, groups, axes }, support, rootLabels) {
  let collisions = 0;
  for (const [, m, color] of primes) {
    const mass = pairsOf(m);
    if (!Array.isArray(color) || color.length !== 3 ||
        !color.every(n => Number.isSafeInteger(n) && n >= 0) ||
        color[0] + color[1] + color[2] !== mass)
      throw new RangeError('Invalid collision counts');
    collisions += mass;
  }
  // Growth uses a unit-area reference canvas. Resize only the rendered circle.
  const eligible = new Map(primes.map(([p]) => [p, []]));
  const positions = axes === undefined ? null : decodeAxes(axes, rootLabels.length);
  const roots = rootLabels.map((labels, i) => {
    if (!labels.length) throw new RangeError('Empty root support');
    for (const p of labels) eligible.get(p).push(i);
    return positions ? positions[i] : circlePoint(i, rootLabels.length, referenceRadius);
  });
  const all = roots.map((_, i) => i);
  for (const [p, m] of primes) {
    const indices = eligible.get(p);
    const capacity = indices.reduce((sum, i) => sum + groups[i][1], 0);
    if (indices.length > m || capacity < m) throw new RangeError('Invalid root support');
    if (indices.length === roots.length) eligible.set(p, all);
  }
  const attractors = collisionTargets(primes, support);
  for (const point of attractors) point.eligible = eligible.get(point.label);
  const weightUnit = attractors.length
    ? attractors.reduce((sum, point) => sum + point.weight, 0) / attractors.length : 1;
  return {
    attractors, collisions, weightUnit, ordinates,
    roots, rootLabels, groups, circular: true,
    colorRange: channelRanges(primes.map(row => row[2])),
    influence, kill: 0.075, step: 0.05, maxSteps: 320, maxNodes: 160000, splitOnStall: true,
  };
}

// The production view needs only the packed graph. Keep the quadratic
// reference selector and its arithmetic imports out of the browser bundle.
function packedField(state) {
  return fromContacts(state, decodeSupport(state.support, state.primes.length), decodeIncidence(state));
}

export function bankField(state) {
  if (typeof state.axes !== 'string') throw new RangeError('Missing spectral root axes');
  return packedField(state);
}

export function treeField(state) {
  // Small reference fixtures may explicitly model a regular polygon.
  if (state.ordinates !== undefined) return packedField(state);

  // The reference field computes the same counts directly from the rows.
  const terms = k0(state.total);
  if (!terms.length || terms.some(([, n]) => BigInt(n) < 0n))
    throw new RangeError('Expected a nonempty effective class');
  const columns = new Map(terms.map(([p], i) => [p, i]));
  const counts = new Uint32Array(terms.length);
  const rows = state.frames.map(({ weights }) => weights.map(({ p, weight }) => {
    if (typeof weight !== 'string' || !weight.trim() || !(Math.abs(Number(weight)) <= 1))
      throw new RangeError('Invalid observation');
    const i = columns.get(p);
    if (i === undefined) throw new RangeError('Unknown point observation');
    counts[i]++;
    return i;
  }));
  if (counts.includes(0)) throw new RangeError('Missing point observation');
  const colors = collisionColors(terms.length, rows);
  const primes = terms.map(([p], i) => [p, counts[i], colors[i]]);
  const support = countLinks(terms.length, rows);
  const classes = collisionGroups(support, rows);
  const groups = classes.map(({ score, size }) => [score, size]);
  const rootLabels = classes.map(({ columns }) => primes.flatMap(([p], i) => columns.has(i) ? [p] : []));
  return fromContacts({ primes, ordinates: rows.length, groups }, support, rootLabels);
}

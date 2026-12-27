import { k0 } from '../k-theory/k0.js';
import { selectState } from '../k-theory/selection.js';
import { decodePrefix } from '../domain/spectral-prefix.js';
import { channelRanges, collisionColors } from './collisions.js';
import { collisionTargets, countLinks, pairsOf, sourceAxis, sourcePosition, influence } from './space.js';

export function prefixState(bytes) {
  const frames = decodePrefix(bytes).map(height => [height]);
  return selectState({ frames, limit: 97, count: 5, precision: 15 });
}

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

export function unpackRoots({ roots, primes, count }) {
  if (Array.isArray(roots)) return roots;
  const bytes = atob(roots.data);
  if (!Number.isInteger(count) || count <= 0 || bytes.length % count)
    throw new RangeError('Invalid source table');
  const merged = new Map(roots.merged);
  return Array.from({ length: bytes.length / count }, (_, i) => {
    if (merged.has(i)) return merged.get(i);
    const row = [0];
    for (let j = 0; j < count; j++) {
      const prime = primes[bytes.charCodeAt(i * count + j)];
      if (!prime) throw new RangeError('Invalid source column');
      row[0] += pairsOf(prime[1]);
      row.push(prime[0]);
    }
    return row;
  });
}

function fromContacts(state, support) {
  const { primes, ordinates } = state;
  const roots = unpackRoots(state);
  let collisions = 0;
  const eligible = new Map();
  for (const [p, m, color] of primes) {
    const mass = pairsOf(m);
    if (!Array.isArray(color) || color.length !== 3 ||
        !color.every(n => Number.isSafeInteger(n) && n >= 0) ||
        color[0] + color[1] + color[2] !== mass)
      throw new RangeError('Invalid collision counts');
    collisions += mass;
    eligible.set(p, []);
  }
  const levels = roots.map(row => row[0]);
  const rootLabels = roots.map(row => row.slice(1));
  for (const [i, labels] of rootLabels.entries())
    for (const p of labels) eligible.get(p).push(i);
  const attractors = collisionTargets(primes, support);
  for (const point of attractors) point.eligible = eligible.get(point.label);
  const weightUnit = attractors.length
    ? attractors.reduce((sum, point) => sum + point.weight, 0) / attractors.length : 1;
  return {
    attractors, collisions, weightUnit, levels, rootLabels, ordinates,
    colorRange: channelRanges(primes.map(row => row[2])),
    roots: levels.map(level => sourcePosition(level, state)),
    spherical: true, influence, kill: 0.075, step: 0.05, maxSteps: 320, maxNodes: 160000, splitOnStall: true,
  };
}

export function treeField(state) {
  if (state.ordinates !== undefined)
    return fromContacts(state, decodeSupport(state.support, state.primes.length));

  // The reference field keeps every distinct source level. Only membership
  // survives selection: neither spectral scores nor zero heights set geometry.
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
  const sources = new Map();
  const levels = rows.map(row => {
    const level = row.reduce((sum, i) => sum + pairsOf(counts[i]), 0);
    if (!sources.has(level)) sources.set(level, new Set());
    for (const i of row) sources.get(level).add(primes[i][0]);
    return level;
  });
  const roots = Array.from(sources, ([level, points]) => [level, ...points]).sort((a, b) => a[0] - b[0]);
  return fromContacts({
    primes, roots, ...sourceAxis(levels), ordinates: rows.length,
  }, countLinks(terms.length, rows));
}

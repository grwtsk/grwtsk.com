// Keep the complete incidence statistics and the first-generation winners
// and both poles. The source bank stays offline.
import { selectBank } from './bank.js';
import { bankCollisions } from './collisions.js';
import { collisionTargets, pairsOf, pairSlot, sourceAxis, sourceY } from './space.js';

// Store the upper triangle losslessly. All entries share the same offset
// and bit width. In the production bank this costs 10 bits per pair.
function encodeSupport(support) {
  let base = support[0] ?? 0, max = base;
  for (const n of support) {
    base = Math.min(base, n);
    max = Math.max(max, n);
  }
  const bits = 32 - Math.clz32(max - base);
  const bytes = Buffer.alloc(Math.ceil(support.length * bits / 8));
  let word = 0, used = 0, index = 0;
  for (const n of support) {
    word += (n - base) * 2 ** used;
    used += bits;
    while (used >= 8) {
      bytes[index++] = word % 256;
      word = Math.floor(word / 256);
      used -= 8;
    }
  }
  if (used) bytes[index] = word;
  return { base, bits, data: bytes.toString('base64') };
}

export function projectBank(bank) {
  const { heights, primes: labels, picks, counts, count } = bank;
  const { colors, support } = bankCollisions(labels.length, picks, count);
  const masses = Float64Array.from(counts, pairsOf);
  const selected = labels.flatMap((_, i) => counts[i] ? [i] : []);
  const primes = selected.map(i => [labels[i], counts[i], colors[i]]);
  const links = new Uint32Array(pairsOf(primes.length));
  for (const [i, a] of selected.entries())
    for (let j = 0; j < i; j++) links[pairSlot(i, j)] = support[pairSlot(a, selected[j])];

  // A zero sits at the sum of the collision masses of all its selections.
  // The full range is fixed here, before any source can be removed.
  const levels = new Float64Array(heights.length);
  const columns = Array.from(counts, n => new Float64Array(n));
  const cursor = new Uint32Array(counts.length);
  for (let i = 0; i < levels.length; i++) {
    let level = 0;
    for (let j = 0; j < count; j++) level += masses[picks[i * count + j]];
    levels[i] = level;
    for (let j = 0; j < count; j++) {
      const index = picks[i * count + j];
      columns[index][cursor[index]++] = level;
    }
  }
  const axis = sourceAxis(levels);
  const byLabel = new Map(labels.map((p, i) => [p, columns[i].sort()]));
  const winners = new Map([[axis.minLevel, new Set()], [axis.maxLevel, new Set()]]);
  // All sources lie on the polar axis. Only the eligible levels immediately
  // bracketing the target's y can win. The lower level wins an exact tie.
  for (const { label, position: [, y] } of collisionTargets(primes, links)) {
    const column = byLabel.get(label);
    let lo = 0, hi = column.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (sourceY(column[mid], axis) < y) lo = mid + 1;
      else hi = mid;
    }
    if (lo && (lo === column.length ||
        y - sourceY(column[lo - 1], axis) <= sourceY(column[lo], axis) - y)) lo--;
    winners.set(column[lo], new Set());
  }
  // Nonwinning sources cannot win later. Retain both poles even if dormant,
  // and recover the full union of labels at each retained level.
  for (let i = 0; i < levels.length; i++) {
    const points = winners.get(levels[i]);
    if (points) for (let j = 0; j < count; j++) points.add(labels[picks[i * count + j]]);
  }
  const roots = Array.from(winners, ([level, points]) => [level, ...points]).sort((a, b) => a[0] - b[0]);
  return { ordinates: heights.length, first: heights[0], last: heights.at(-1), count,
    primes, support: encodeSupport(links), ...axis, roots };
}

// A single selection already determines its exact level. Pack one byte
// per selected column and store unions of distinct selections separately.
export function packProjection(state) {
  const { primes, roots, count } = state;
  if (!count || primes.length > 256) return state;
  const index = new Map(primes.map(([p], i) => [p, i]));
  const bytes = Buffer.alloc(roots.length * count);
  const merged = [];
  for (const [i, row] of roots.entries()) {
    if (row.length !== count + 1) merged.push([i, row]);
    else for (let j = 0; j < count; j++) bytes[i * count + j] = index.get(row[j + 1]);
  }
  return { ...state, roots: { data: bytes.toString('base64'), merged } };
}

export function compileBank(chunks) {
  return projectBank(selectBank(chunks));
}

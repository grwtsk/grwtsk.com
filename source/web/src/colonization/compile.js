// Keep the complete incidence statistics and exactly the root levels that
// can participate in the first generation. The source bank stays offline.
import { selectBank } from './bank.js';
import { bankCollisions } from './collisions.js';
import { collisionTargets, pairsOf, pairSlot, sourceY } from './space.js';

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
  let minLevel = Infinity, maxLevel = -Infinity;
  for (let i = 0; i < levels.length; i++) {
    let level = 0;
    for (let j = 0; j < count; j++) level += masses[picks[i * count + j]];
    levels[i] = level;
    minLevel = Math.min(minLevel, level);
    maxLevel = Math.max(maxLevel, level);
  }

  const targets = collisionTargets(primes, links);
  const indices = new Map(labels.map((p, i) => [p, i]));
  const queries = labels.map(() => []);
  // All targets above the root interval choose the same highest eligible
  // level for their source label. One query per label suffices there.
  const top = sourceY(maxLevel, minLevel, maxLevel);
  const upper = new Set();
  for (const { label, position: [, y] } of targets) {
    if (y >= top) {
      if (upper.has(label)) continue;
      upper.add(label);
    }
    queries[indices.get(label)].push({ y, best: Infinity, level: Infinity });
  }

  // All origins have x=z=0. Scan each incidence once to find the closest
  // eligible level in y. A tie always belongs to the lower level.
  for (let i = 0; i < levels.length; i++) {
    const level = levels[i], y = sourceY(level, minLevel, maxLevel);
    for (let j = 0; j < count; j++) {
      const candidates = queries[picks[i * count + j]];
      for (let k = 0; k < candidates.length; k++) {
        const t = candidates[k], d = Math.abs(t.y - y);
        if (d < t.best || (d === t.best && level < t.level)) {
          t.best = d;
          t.level = level;
        }
      }
    }
  }
  // A nonwinning root can never win later: active targets only disappear
  // and new nodes can only improve their nearest distances.
  const winners = new Map();
  if (!targets.length) winners.set(minLevel, new Set());
  for (const row of queries) {
    for (const { level } of row) winners.set(level, new Set());
  }
  for (let i = 0; i < levels.length; i++) {
    const points = winners.get(levels[i]);
    if (points) for (let j = 0; j < count; j++) points.add(labels[picks[i * count + j]]);
  }
  const roots = Array.from(winners, ([level, points]) => [level, ...points]).sort((a, b) => a[0] - b[0]);
  return { ordinates: heights.length, first: heights[0], last: heights.at(-1), count,
    primes, support: encodeSupport(links), minLevel, maxLevel, roots };
}

export function compileBank(chunks) {
  return projectBank(selectBank(chunks));
}

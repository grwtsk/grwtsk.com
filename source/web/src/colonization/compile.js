// Keep the exact support of each collision group separate from the global
// multiplicities, collision channels and pair counts.
import { selectBank } from './bank.js';
import { bankCollisions } from './collisions.js';
import { collisionGroups } from './groups.js';
import { pairsOf, pairSlot } from './space.js';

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
  const selected = labels.flatMap((_, i) => counts[i] ? [i] : []);
  const primes = selected.map(i => [labels[i], counts[i], colors[i]]);
  const links = new Uint32Array(pairsOf(primes.length));
  for (const [i, a] of selected.entries())
    for (let j = 0; j < i; j++) links[pairSlot(i, j)] = support[pairSlot(a, selected[j])];

  if (heights.length * count !== picks.length) throw new RangeError('Invalid row count');
  // Heights provide range metadata only. Grouping reads selections alone.
  let first = Infinity, last = -Infinity;
  for (const height of heights) {
    first = Math.min(first, height);
    last = Math.max(last, height);
  }
  function* rows() {
    for (let i = 0; i < picks.length; i += count) yield picks.subarray(i, i + count);
  }
  const classes = collisionGroups(support, rows());
  // Pack columns in the projection's order, independent of which row
  // first introduced a prime to its group.
  const bits = Buffer.alloc(Math.ceil(classes.length * primes.length / 8));
  const groups = classes.map(({ score, size, columns }, i) => {
    for (let j = 0; j < selected.length; j++) {
      if (!columns.has(selected[j])) continue;
      const bit = i * primes.length + j;
      bits[bit >>> 3] |= 1 << (bit & 7);
    }
    return [score, size];
  });
  return { ordinates: heights.length, first, last, count, primes,
    support: encodeSupport(links), groups, incidence: bits.toString('base64') };
}

export function compileBank(chunks) {
  return projectBank(selectBank(chunks));
}

// The center pools all zero rows. The full selection multiplicities,
// collision channels and pair counts are sufficient for growth.
import { selectBank } from './bank.js';
import { bankCollisions } from './collisions.js';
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

  return { ordinates: heights.length, first: heights[0], last: heights.at(-1), count,
    primes, support: encodeSupport(links) };
}

export function compileBank(chunks) {
  return projectBank(selectBank(chunks));
}

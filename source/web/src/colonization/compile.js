// Keep the exact support of each cyclic class separate from the global
// multiplicities, collision channels and pair counts.
import { selectBank } from './bank.js';
import { bankCollisions } from './collisions.js';
import { perimeterOrder } from './perimeter.js';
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

  // One bit per (root, selected column). Repeated selections at the same
  // root share a bit, but each still contributes to the global counts.
  const order = perimeterOrder(heights.length);
  const columns = new Uint32Array(labels.length);
  selected.forEach((p, i) => { columns[p] = i; });
  const bits = Buffer.alloc(Math.ceil(order * primes.length / 8));
  for (let row = 0; row < heights.length; row++) {
    const base = (row % order) * primes.length;
    for (let j = 0; j < count; j++) {
      const bit = base + columns[picks[row * count + j]];
      bits[bit >>> 3] |= 1 << (bit & 7);
    }
  }
  return { ordinates: heights.length, first: heights[0], last: heights.at(-1), count,
    primes, support: encodeSupport(links), incidence: bits.toString('base64') };
}

export function compileBank(chunks) {
  return projectBank(selectBank(chunks));
}

// Contacts and sounds depend on the selected rows. Only prime labels
// pass from this layer to the all-prime circulation calculation.
import { bankCollisions } from './collisions.js';
import { vortexRoots } from './vortex.js';
import { pairsOf, pairSlot } from './space.js';

// Store the upper triangle losslessly. All entries share the same offset
// and bit width, computed from the observed range of pair counts.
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
  const { heights, primes: labels, picks, counts, offsets } = bank;
  if (offsets.length !== heights.length + 1 || offsets[0] || offsets.at(-1) !== picks.length)
    throw new RangeError('Invalid row count');
  const { colors, support } = bankCollisions(labels.length, picks, offsets);
  const selected = labels.flatMap((_, i) => counts[i] ? [i] : []).sort((a, b) => labels[a] - labels[b]);
  const primes = selected.map(i => [labels[i], counts[i], colors[i]]);
  const links = new Uint32Array(pairsOf(primes.length));
  for (const [i, a] of selected.entries())
    for (let j = 0; j < i; j++) links[pairSlot(i, j)] = support[pairSlot(a, selected[j])];

  let first = Infinity, last = -Infinity;
  for (const height of heights) {
    first = Math.min(first, height);
    last = Math.max(last, height);
  }
  const vortex = vortexRoots(primes.map(([p]) => p));
  return { ordinates: heights.length, first, last, range: bank.range, incidences: picks.length,
    primes, support: encodeSupport(links), vortex };
}

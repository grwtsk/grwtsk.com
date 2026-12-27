// Build-only projection of all zero/prime incidences. The browser receives
// the full multiplicities, score sums and colors, plus the rows it needs.
import { selectBank } from './bank.js';
import { collisionGraph } from './collisions.js';
import { sampleSectors, sourceY, influence } from './field.js';

export function projectBank(bank, { samples = 15200 } = {}) {
  const { heights, primes, picks, counts, sums, count } = bank;
  const first = heights[0], last = heights.at(-1);
  // Compute the colors before geometry discards any non-winning roots.
  const graph = collisionGraph(primes.length);
  for (let i = 0; i < picks.length; i += count) graph.record(picks, i, i + count);
  const colors = graph.colors();
  const table = primes.flatMap((p, i) => counts[i] ? [[p, counts[i], sums[i], colors[i]]] : []);
  const indices = new Map(primes.map((p, i) => [p, i]));
  const y = i => sourceY(heights[i], first, last);
  function selected(row, prime) {
    const offset = row * count;
    for (let k = 0; k < count; k++) if (picks[offset + k] === prime) return true;
    return false;
  }

  // All roots have x=z=0. In each prime's eligible subsequence, the nearest
  // root is the predecessor or successor of the target's y coordinate.
  // Compare both, preferring the older zero on an exact tie.
  const winners = new Set();
  for (const { label, position } of sampleSectors(table, samples)) {
    const prime = indices.get(label);
    const ty = position[1];
    let lo = 0, hi = heights.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (y(mid) < ty) lo = mid + 1;
      else hi = mid;
    }
    let left = lo - 1, right = lo;
    while (left >= 0 && !selected(left, prime)) left--;
    while (right < heights.length && !selected(right, prime)) right++;
    const closest = right === heights.length || (left >= 0 && ty - y(left) <= y(right) - ty)
      ? left : right;
    if (closest < 0) throw new Error('No eligible root for ' + label);
    // Outside the influence ball no initial root can vote. Such a target
    // may still become reachable by a winning root's descendants.
    if (Math.hypot(position[0], ty - y(closest), position[2]) <= influence)
      winners.add(closest);
  }
  // A root which owns no target can never acquire one later. Distances
  // only decrease and targets only disappear. Descendants of the winners
  // still compete for all five of their parent's prime labels.
  const roots = [...winners].sort((a, b) => a - b).map(i => [
    i, heights[i], ...Array.from(picks.subarray(i * count, (i + 1) * count), j => primes[j]),
  ]);
  return { ordinates: heights.length, count, first, last, samples, primes: table, roots };
}

export function compileBank(chunks) {
  return projectBank(selectBank(chunks));
}

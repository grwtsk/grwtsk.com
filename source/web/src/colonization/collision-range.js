// Build only. Find the least initial segment of the primes covering
// every frequency by a shared crossing. Test all constructive phases
// before narrowing to the display arcs, so coverage is monotone.
import { isPrime } from '../k-theory/k0.js';
import { constructiveSide, phaseRate } from './phase-bounds.js';
import { pairSlot } from './space.js';

export function collisionRange(heights) {
  if (heights.length < 2) throw new RangeError('Collisions need at least two distinct frequencies');
  // The decoder supplies positive dyadic heights in increasing order.
  // Detect inputs too small to reach half a turn even at the largest
  // label representable by the existing prime and logarithm arithmetic.
  let previous = 0;
  for (const h of heights) {
    if (!(h > previous) || !Number.isSafeInteger(h * 524288))
      throw new RangeError('Expected increasing packed heights');
    previous = h;
  }
  if (heights[0] * 32 * Math.LN2 < Math.PI)
    throw new RangeError('No crossing within the supported prime representation');
  const primes = [], bounds = [], completed = [], shared = new Map();
  function extend() {
    let p = primes.length ? primes.at(-1) + 1 : 2;
    while (!isPrime(p)) {
      if (++p > 0xffff_ffff) throw new RangeError('Prime label exceeds the supported integer type');
    }
    primes.push(p);
    bounds.push(phaseRate(p));
    completed.push(0);
  }

  // A pair qualifies precisely when two different rows straddle the
  // peak at the same pair of primes. Swapping the two sides is allowed.
  function repeats(i, j) {
    const slot = pairSlot(i, j);
    if (shared.has(slot)) return shared.get(slot);
    let seen = 0;
    for (const h of heights) {
      const a = constructiveSide(h, bounds[i]);
      if (a && a === -constructiveSide(h, bounds[j]) && ++seen === 2) break;
    }
    shared.set(slot, seen === 2);
    return seen === 2;
  }

  // On each row visit prime endpoints in increasing order. The first
  // successful endpoint is its minimum. Their maximum is necessary
  // and sufficient for the entire bank. No row ranking enters the test.
  const left = [], right = [];
  let critical, last = -1;
  for (let row = 0; row < heights.length; row++) {
    const h = heights[row];
    left.length = right.length = 0;
    search: for (let j = 0; ; j++) {
      if (j === primes.length) extend();
      const side = constructiveSide(h, bounds[j]);
      if (!side) continue;
      const other = side < 0 ? right : left;
      for (const i of other) if (repeats(i, j)) {
        completed[j]++;
        if (j > last) {
          last = j;
          critical = { rank: row + 1, height: h };
        }
        break search;
      }
      (side < 0 ? left : right).push(j);
    }
  }
  return { primes, range: { rule: 'first-shared-phase-crossing', lastPrime: primes.at(-1),
    previousPrime: primes.at(-2), completed, critical } };
}

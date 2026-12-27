import Decimal from 'decimal.js';
import { primesThrough } from '../k-theory/k0.js';

// A difference can straddle two chunks, and the prefix sum never restarts.
// Snapshot streamed chunks because an iterator can reuse its input buffer.
function decodeBank(chunks) {
  let bytes = 0;
  const parts = [];
  for (const chunk of chunks) {
    if (!(chunk instanceof Uint8Array)) throw new TypeError('Expected packed ordinate bytes');
    bytes += chunk.length;
    if (chunk.length) parts.push(Array.isArray(chunks) ? chunk : new Uint8Array(chunk));
  }
  if (!bytes || bytes % 3) throw new RangeError('Expected complete packed ordinates');
  const heights = new Float64Array(bytes / 3);
  let word = 0, bits = 0, ticks = 0, row = 0;
  for (const part of parts) {
    for (let i = 0; i < part.length; i++) {
      word |= part[i] << bits;
      bits += 8;
      if (bits !== 24) continue;
      if (!word) throw new RangeError('Ordinates must increase');
      ticks += word;
      if (!Number.isSafeInteger(ticks)) throw new RangeError('Ordinate outside exact tick range');
      heights[row++] = ticks / 524288;
      word = bits = 0;
    }
  }
  return heights;
}

// Match selectState at 24 significant digits, including its 18 guard digits.
// Only close comparisons pay the cost of decimal logarithms and cosines.
function tieBreaker(primes) {
  const D = Decimal.clone({ precision: 42 });
  const logs = [];
  return (height, candidate, incumbent) => {
    const h = new D(height.toFixed(19));
    const score = i => (logs[i] ??= new D(primes[i]).ln()).times(h).cos().neg().toSD(24);
    // Candidates arrive in ascending prime order, so the incumbent wins ties.
    return score(candidate).gt(score(incumbent));
  };
}

/**
 * One height per row. The count entries starting at row * count in picks
 * index the ascending primes array, in decreasing score order.
 */
export function selectBank(chunks, { limit = 1000, count = 5 } = {}) {
  if (!Number.isInteger(limit) || limit < 2 || limit > 1000)
    throw new RangeError('Expected a prime limit from 2 to 1000');
  const primes = [...primesThrough(limit)];
  if (!Number.isInteger(count) || count < 1 || count > Math.min(32, primes.length))
    throw new RangeError('Invalid selection count');
  const heights = decodeBank(chunks);
  const picks = new Uint8Array(heights.length * count);
  const counts = new Uint32Array(primes.length);
  const sums = new Float64Array(primes.length);
  const correction = new Float64Array(primes.length);
  const logs = Float64Array.from(primes, Math.log);
  const rates = logs.map(log => log / (2 * Math.PI));
  const prefer = tieBreaker(primes);
  const distances = new Float64Array(count);
  const selected = new Uint8Array(count);
  const last = count - 1;

  for (let row = 0; row < heights.length; row++) {
    const h = heights[row];
    // -cos is largest at half-integer turns. The roundoff guard grows
    // with the unreduced phase and applies inside the retained list too.
    const guard = 16 * Number.EPSILON * Math.max(1, h * rates[rates.length - 1]);
    distances.fill(Infinity);
    for (let i = 0; i < rates.length; i++) {
      const turns = h * rates[i];
      const d = Math.abs(turns - Math.floor(turns) - 0.5);
      if (d > distances[last] + guard) continue;
      if (d >= distances[last] - guard && !prefer(h, i, selected[last])) continue;
      let j = last;
      while (j > 0) {
        const gap = d - distances[j - 1];
        if (gap > guard || (gap >= -guard && !prefer(h, i, selected[j - 1]))) break;
        distances[j] = distances[j - 1];
        selected[j] = selected[j - 1];
        j--;
      }
      distances[j] = d;
      selected[j] = i;
    }
    for (let j = 0; j < count; j++) {
      const i = selected[j];
      picks[row * count + j] = i;
      counts[i]++;
      // Compensated sum of the selected scores in the original phase.
      const value = -Math.cos(h * logs[i]) - correction[i];
      const next = sums[i] + value;
      correction[i] = (next - sums[i]) - value;
      sums[i] = next;
    }
  }
  return { heights, primes, picks, counts, sums, count };
}

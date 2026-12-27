import Decimal from 'decimal.js';
import { add, pointClass, primesThrough } from './k0.js';

// Decimal selection is one source of effective classes. Rank and weight are
// extra observations, independent of the integer multiplicity at each point.
export function selectState({ frames, precision = 24, limit = 300, count = 8 }) {
  for (const [name, value, min, max] of [
    ['precision', precision, 4, 80], ['limit', limit, 2, 1000], ['count', count, 1, 32],
  ]) {
    if (!Number.isInteger(value) || value < min || value > max)
      throw new RangeError(name + ' must be an integer from ' + min + ' to ' + max);
  }
  if (!Array.isArray(frames) || !frames.length || frames.length > 256)
    throw new RangeError('Enter 1–256 frames with up to 512 heights total');
  let size = 0;
  for (const frame of frames) {
    if (!Array.isArray(frame) || !frame.length || (size += frame.length) > 512)
      throw new RangeError('Enter 1–256 frames with up to 512 heights total');
  }
  const D = Decimal.clone({ precision: precision + 18 });
  const primes = [...primesThrough(limit)];
  if (count > primes.length) throw new RangeError('Only ' + primes.length + ' primes in range');
  const logs = primes.map(p => new D(p).ln());
  const cache = new Map();
  function spectrum(s) {
    if (typeof s !== 'string' || !/^\d{1,12}(\.\d{1,80})?$/.test(s) || !new D(s).gt(0))
      throw new TypeError('Use positive decimal strings up to 12 integer and 80 fractional digits');
    if (!cache.has(s)) cache.set(s, logs.map(l => l.times(s).cos().neg()));
    return cache.get(s);
  }

  const selected = frames.map(heights => {
    const rows = Array.from(heights, spectrum);
    const ranked = primes.map((p, i) => ({
      p, weight: rows.reduce((a, row) => a.plus(row[i]), new D(0)).div(rows.length).toSD(precision),
    })).sort((a, b) => b.weight.cmp(a.weight) || a.p - b.p).slice(0, count);
    const value = pointClass(ranked.map(({ p }) => p));
    const weights = ranked.map(({ p, weight }) => Object.freeze({ p, weight: weight.toString() }));
    return Object.freeze({ heights: Object.freeze([...heights]), value, weights: Object.freeze(weights) });
  });
  return Object.freeze({
    precision, limit, count, frames: Object.freeze(selected), total: add(...selected.map(f => f.value)),
  });
}

import { phaseRate, resolveArc, riemannSiegelLimit } from './phase-bounds.js';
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

// The target phase is the maximum of -cos, half a turn. Expand a
// symmetric closed arc just until both directions are represented.
// A one-sided row must traverse the far side of the circle, hence covers
// the full set. The production bank has no one-sided rows.
export function arcRadius(r, guard = 0) {
  let left = -1, right = -1;
  for (let i = 0; i < r.length; i++) {
    const d = Math.abs(r[i]);
    if (d < guard || 0.5 - d < guard) return NaN;
    if (r[i] <= 0 && (left < 0 || r[i] > r[left])) left = i;
    if (r[i] >= 0 && (right < 0 || r[i] < r[right])) right = i;
  }
  if (left < 0 || right < 0) return 0.5;
  const radius = Math.max(-r[left], r[right]);
  // Both defining points belong even when their distances nearly tie.
  // Any other ambiguous membership goes to the interval calculation.
  if (guard) for (let i = 0; i < r.length; i++)
    if (i !== left && i !== right && Math.abs(Math.abs(r[i]) - radius) <= guard) return NaN;
  return radius;
}

export function selectBank(chunks, { limit, count } = {}) {
  if (limit !== undefined || count !== undefined)
    throw new RangeError('The packed bank determines the prime range and selection sizes');
  const heights = decodeBank(chunks);
  // Positive differences make the final decoded height the maximum.
  // Every row uses the union of prime supports of the main sums.
  const height = heights.at(-1);
  const lastTerm = riemannSiegelLimit(height);
  const primes = [...primesThrough(lastTerm)];
  if (!primes.length) throw new RangeError('No prime in the Riemann–Siegel main sum');
  return { ...selectPhases(heights, primes),
    range: { rule: 'riemann-siegel-main-sum', height, lastTerm, lastPrime: primes.at(-1) } };
}

// The same phase calculation can be checked on synthetic point sets.
export function selectPhases(heights, primes) {
  if (!primes.length || primes.some((p, i) => i && p <= primes[i - 1]))
    throw new RangeError('Expected increasing source primes');
  const Index = primes.length <= 256 ? Uint8Array : primes.length <= 65536 ? Uint16Array : Uint32Array;
  const offsets = new Uint32Array(heights.length + 1);
  const counts = new Uint32Array(primes.length), histogram = new Uint32Array(primes.length + 1);
  const sums = new Float64Array(primes.length), correction = new Float64Array(primes.length);
  const bounds = primes.map(phaseRate), rates = Float64Array.from(bounds, b => b.rate);
  const logs = Float64Array.from(primes, Math.log), r = new Float64Array(primes.length);
  let data = new Index(heights.length), size = 0, refined = 0, oneSided = 0;
  for (let row = 0; row < heights.length; row++) {
    const h = heights[row];
    // Dyadic heights are exact. The bounds are narrower than 2^-140.
    // Allow for rate conversion, multiplication, phase reduction and
    // comparisons on both sides of the boundary. This guard only selects
    // arithmetic precision. It never widens the accepted arc.
    const guard = 32 * Number.EPSILON * Math.max(1, h * rates[r.length - 1]);
    for (let i = 0; i < rates.length; i++) {
      const turns = h * rates[i];
      r[i] = turns - Math.floor(turns) - 0.5;
    }
    const radius = arcRadius(r, guard);
    const resolved = Number.isNaN(radius) ? resolveArc(h, bounds) : null;
    if (resolved) refined++;
    if (resolved ? resolved.oneSided : radius === 0.5) oneSided++;
    for (let i = 0; i < r.length; i++) {
      if (resolved ? !resolved.mask[i] : Math.abs(r[i]) > radius) continue;
      if (size === data.length) {
        const next = new Index(2 * size);
        next.set(data);
        data = next;
      }
      data[size++] = i;
      counts[i]++;
      const value = -Math.cos(h * logs[i]) - correction[i];
      const next = sums[i] + value;
      correction[i] = (next - sums[i]) - value;
      sums[i] = next;
    }
    if (size > 0xffff_ffff) throw new RangeError('Selection offsets exceed 32 bits');
    offsets[row + 1] = size;
    histogram[size - offsets[row]]++;
  }
  return { heights, primes, offsets, picks: data.subarray(0, size), counts, sums,
    histogram: Array.from(histogram), refined, oneSided };
}

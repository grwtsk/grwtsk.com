// A zero of ordinate γ supplies the unit phase exp(iγ) at unit log-distance.
// The directed current between consecutive phases is their determinant.
// The least-squares constant tangential velocity is the mean determinant.
// The density histogram is only a rendering of the measure, never an input
// to its moments, the current, or the collision calculation.
import { vortexRoots } from './vortex.js';

export function zeroVortex({ heights, primes, offsets, picks }, selected) {
  const n = heights.length;
  if (n < 2) throw new RangeError('The zero current requires two ordinates');
  // Production arrives already ordered. Preserve the association between
  // a height and its incidences for arbitrarily ordered reference fixtures.
  let order;
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(heights[i])) throw new RangeError('Invalid ordinate');
    if (i && heights[i] < heights[i - 1] && !order)
      order = Uint32Array.from({ length: n }, (_, j) => j).sort((a, b) => heights[a] - heights[b]);
  }
  const density = new Uint32Array(Math.ceil(Math.sqrt(n)));
  const re = new Float64Array(primes.length), im = new Float64Array(primes.length);
  const count = new Uint32Array(primes.length);
  let previous, sum = 0, correction = 0;
  for (let i = 0; i < n; i++) {
    const row = order ? order[i] : i;
    const gamma = heights[row], x = Math.cos(gamma), y = Math.sin(gamma);
    const turns = gamma / (2 * Math.PI);
    density[Math.floor((turns - Math.floor(turns)) * density.length)]++;
    if (i) {
      // Subtract the exact packed ordinates before taking the sine.
      const step = Math.sin(gamma - previous) - correction;
      const next = sum + step;
      correction = (next - sum) - step;
      sum = next;
    }
    previous = gamma;
    for (let k = offsets[row]; k < offsets[row + 1]; k++) {
      const p = picks[k];
      re[p] += x;
      im[p] += y;
      count[p]++;
    }
  }
  const base = vortexRoots(selected.map(j => primes[j]));
  const roots = base.roots.map((mark, i) => {
    const j = selected[i], u = re[j], v = im[j];
    const length = Math.hypot(u, v);
    if (!(length > Number.EPSILON * count[j]))
      throw new RangeError('Undefined zero phase at prime ' + mark.prime);
    // Transport each all-prime mark by its own circular mean. The product
    // keeps the prime phase origin and allows the whole circle to be used.
    const x = (mark.x * u - mark.y * v) / length;
    const y = (mark.y * u + mark.x * v) / length;
    return { ...mark, x, y, sumX: u, sumY: v, count: count[j] };
  });
  const current = sum / (n - 1);
  return { ...base, primeSpin: base.spin, spin: base.spin * current, roots,
    zeros: { count: n, current, density: Array.from(density) } };
}

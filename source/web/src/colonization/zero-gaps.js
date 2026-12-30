// Browser side. Each knot gives a normalized spacing and its cumulative
// rank. Monotone cubic Hermite interpolation preserves the ordering of
// the empirical CDF. Use a weighted harmonic mean of adjacent slopes and
// flatten both ends where the function joins a constant.
function slope(x, rank, i) {
  if (!i || i === x.length - 1) return 0;
  const a = x[i] - x[i - 1], b = x[i + 1] - x[i];
  const left = (rank[i] - rank[i - 1]) / a, right = (rank[i + 1] - rank[i]) / b;
  return 3 * (a + b) / ((a + 2 * b) / left + (2 * a + b) / right);
}

function cubic(y0, y1, left, right, t) {
  const u = 1 - t;
  return y0 + t * t * (3 - 2 * t) * (y1 - y0) + t * u * (u * left - t * right);
}

export function gapCDF({ x, rank, count, min, max }, s) {
  if (s >= max) return 1;
  if (s <= min) return 0;
  let lo = 0, hi = x.length - 1;
  while (hi - lo > 1) {
    const mid = (hi + lo) >>> 1;
    if (x[mid] <= s) lo = mid;
    else hi = mid;
  }
  const h = x[hi] - x[lo];
  return cubic(rank[lo], rank[hi], h * slope(x, rank, lo), h * slope(x, rank, hi), (s - x[lo]) / h) / count;
}

// Build side only. With z=4s²/π, integrating the beta=2 Wigner surmise
// gives P(3/2,z). Sum its positive series without subtracting two near-
// equal terms at small s. This benchmark never enters the fitted curve.
function wignerCDF(s) {
  const z = 4 * s * s / Math.PI;
  if (z > 42) return 1;
  let sum = 1, term = 1;
  for (let k = 1; term > sum * Number.EPSILON; k++) {
    term *= z / (k + 1.5);
    sum += term;
  }
  return Math.min(1, 4 / 3 * Math.sqrt(z / Math.PI) * z * Math.exp(-z) * sum);
}

// Refine the interval with the largest vertical error at the actual
// spacing responsible for it. A split changes both adjacent tangents,
// so only the two new intervals and their immediate neighbors need work.
function knots(gaps) {
  const n = gaps.length, x = [gaps[0], gaps[n - 1]], rank = [0, n];
  // Resolve a fraction of the 1/sqrt(n) sampling scale. Limit the
  // serialized table to 160 spacing/rank pairs on irregular inputs.
  const tolerance = Math.sqrt(n) / 8;
  function segment(j) {
    const lo = x[j], hi = x[j + 1], h = hi - lo;
    const a = rank[j], b = rank[j + 1];
    const left = h * slope(x, rank, j), right = h * slope(x, rank, j + 1);
    let error = 0, at;
    for (let i = a; i < b - 1; i++) {
      if (gaps[i] === lo || gaps[i] === hi) continue;
      const predicted = cubic(a, b, left, right, (gaps[i] - lo) / h);
      const e = Math.abs(i + 0.5 - predicted) + 0.5;
      if (e > error) { error = e; at = i; }
    }
    return { error, at };
  }
  const pieces = [segment(0)];
  while (x.length < 160) {
    let j = 0;
    for (let k = 1; k < pieces.length; k++) if (pieces[k].error > pieces[j].error) j = k;
    if (pieces[j].error <= tolerance) break;
    const { at } = pieces[j];
    x.splice(j + 1, 0, gaps[at]);
    rank.splice(j + 1, 0, at + 1);
    pieces.splice(j, 1, segment(j), segment(j + 1));
    if (j) pieces[j - 1] = segment(j - 1);
    if (j + 2 < pieces.length) pieces[j + 2] = segment(j + 2);
  }
  return { x, rank };
}

export function gapSpectrum(heights) {
  const count = heights.length - 1;
  if (count < 1) throw new RangeError('Expected at least two ordinates');
  const gaps = new Float64Array(count);
  let first, previous;
  for (let i = 0; i <= count; i++) {
    // Leading smooth Riemann–von Mangoldt count. The additive constant
    // drops out of consecutive differences.
    const x = heights[i] / (2 * Math.PI);
    const unfolded = x * (Math.log(x) - 1);
    if (x < 1 || !Number.isFinite(unfolded) || (i && !(unfolded > previous)))
      throw new RangeError('Expected increasing finite ordinates above 2π');
    if (i) gaps[i - 1] = unfolded - previous;
    else first = unfolded;
    previous = unfolded;
  }
  const rawMean = (previous - first) / count;
  let sum = 0;
  for (let i = 0; i < count; i++) {
    gaps[i] /= rawMean;
    sum += (gaps[i] - 1) ** 2;
  }
  gaps.sort();
  const min = gaps[0], max = gaps[count - 1];
  const table = min === max ? { x: [max], rank: [count] } : knots(gaps);
  const spectrum = { count, rawMean, mean: 1, variance: sum / count, min, max, ...table };
  // For continuous monotone comparisons both suprema occur on a side
  // of an empirical jump. Evaluate every jump, including both tails.
  let wignerKS = 0, maxError = 0;
  for (let i = 0; i < count; i++) {
    const left = i / count, right = (i + 1) / count;
    const ref = wignerCDF(gaps[i]), fit = gapCDF(spectrum, gaps[i]);
    wignerKS = Math.max(wignerKS, ref - left, right - ref);
    if (min !== max) maxError = Math.max(maxError, fit - left, right - fit);
  }
  return { ...spectrum, wignerKS, maxError };
}

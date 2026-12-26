// The default cubic and its signed normalization match affine/src/spectral.rs.
// Cache only the window function. No score, crossing or prime data enters here.
const GRID = 65536;
const AREA = 0.15 * (1.19 * 1.555 + 0.845 * 1.935);
const BLOCK = 16384;
let weights;

function windowTable() {
  if (weights) return weights;
  weights = new Float64Array(GRID + 2);
  for (let j = 1; j < GRID; j++) {
    let a = 0,
      b = 1;
    for (let i = 0; i < 40; i++) {
      const t = (a + b) / 2,
        s = 1 - t;
      if (3 * t * s * (s * 0.065 + t * 0.555) + t * t * t < j / GRID) a = t;
      else b = t;
    }
    const t = (a + b) / 2,
      s = 1 - t;
    weights[j] = 3 * t * s * (s * 1.19 + t * 0.845);
  }
  return weights;
}

function width(table, x) {
  const i = Math.floor(x);
  return table[i] + (table[i + 1] - table[i]) * (x - i);
}

// Render the same interpolated aperture as the detector, including its
// strict cutoff when the final packed ordinate rounds up to the endpoint.
export function apertureWeight(g, high) {
  return g >= high ? 0 : width(windowTable(), g * (GRID / high));
}

function normalize(sum, x, high) {
  return (sum * 2 * Math.PI * Math.sqrt(x)) / (high * AREA * Math.log(x));
}

function* direct(z, n, start, length, high, grid) {
  const table = windowTable(),
    scale = GRID / high;
  const scores = new Float64Array(length);
  const logs = Float64Array.from(scores, (_, k) => Math.log(start + k));
  const block = Math.max(1, Math.floor(BLOCK / length));
  for (let base = 0; base < n; base += block) {
    const end = Math.min(n, base + block);
    for (let i = base; i < end; i++) {
      const g = Math.round(z[i] * grid) / grid;
      if (g >= high) continue;
      const w = width(table, g * scale);
      for (let k = 0; k < length; k++) scores[k] -= w * Math.cos(g * logs[k]);
    }
    if (end < n) yield;
  }
  for (let k = 0; k < length; k++) scores[k] = normalize(scores[k], start + k, high);
  return scores;
}

// A rounded frequency is an integer times a power of two. Split that
// integer into three equal-width digits. Form exp(i digit * step) from its
// set bits, with at most 14 products and no long drifting recurrence.
function rotations(step, count) {
  const pairs = new Float64Array(2 * count);
  pairs[0] = 1;
  for (let d = 1; d < count; d *= 2) {
    const c = Math.cos(d * step),
      s = Math.sin(d * step);
    for (let i = 0; i < 2 * Math.min(d, count - d); i += 2) {
      pairs[2 * d + i] = c * pairs[i] - s * pairs[i + 1];
      pairs[2 * d + i + 1] = s * pairs[i] + c * pairs[i + 1];
    }
  }
  return pairs;
}

// For time u+v, split g into a bin centre c and residual r. Accumulate
// -B(g/H) exp(i g u) (r span)^k for k=0..6, once for the entire block.
// At readout multiply by exp(i c v) and the Taylor factors for exp(i r v).
// |r v| <= 3/64, so the real-variable Taylor remainder of the complex
// exponential is at most (3/64)^7 / 7! < 1e-13 per unit of absolute weight.
function* moments(z, n, start, length, high, grid, u, span, bins) {
  const table = windowTable(),
    scale = GRID / high;
  const step = u / grid;
  const shift = Math.ceil(Math.log2(Math.round(high * grid) + 1) / 3);
  const radix = 2 ** shift,
    mask = radix - 1,
    square = radix * radix;
  const lo = rotations(step, radix);
  const mid = rotations(step * radix, radix);
  const hi = rotations(step * square, Math.floor((high * grid) / square) + 1);
  const stride = high / bins;
  const sums = new Float64Array(14 * bins);
  for (let base = 0; base < n; base += BLOCK) {
    const end = Math.min(n, base + BLOCK);
    for (let i = base; i < end; i++) {
      const q = Math.round(z[i] * grid);
      const g = q / grid;
      if (g >= high) continue;
      const w = -width(table, g * scale);
      // The two lower digits together span at most 28 bits.
      const a = 2 * (q & mask),
        b = 2 * ((q >>> shift) & mask),
        d = 2 * Math.floor(q / square);
      const x = lo[a] * mid[b] - lo[a + 1] * mid[b + 1];
      const y = lo[a] * mid[b + 1] + lo[a + 1] * mid[b];
      let re = w * (x * hi[d] - y * hi[d + 1]);
      let im = w * (x * hi[d + 1] + y * hi[d]);
      const bin = Math.min(bins - 1, Math.floor(g / stride));
      const delta = (g - (bin + 0.5) * stride) * span;
      for (let j = 14 * bin; j < 14 * bin + 14; j += 2) {
        sums[j] += re;
        sums[j + 1] += im;
        re *= delta;
        im *= delta;
      }
    }
    yield;
  }
  const scores = new Float64Array(length);
  for (let k = 0; k < length; k++) {
    const v = Math.log(start + k) - u,
      t = v / span;
    let total = 0;
    for (let bin = 0; bin < bins; bin++) {
      const j = 14 * bin;
      let re = sums[j + 12],
        im = sums[j + 13];
      for (let p = 6; p >= 1; p--) {
        const next = sums[j + 2 * p - 2] - (t / p) * im;
        im = sums[j + 2 * p - 1] + (t / p) * re;
        re = next;
      }
      const angle = (bin + 0.5) * stride * v;
      total += re * Math.cos(angle) - im * Math.sin(angle);
    }
    scores[k] = normalize(total, start + k, high);
    // Roundoff can matter at the threshold. Recompute ambiguous cells in
    // source rank order using the direct phase, just as in the Rust probe.
    const guard = 1e-6 + 4 * Number.EPSILON * ((2 * Math.PI * Math.sqrt(start + k) * n) / AREA);
    if (Math.abs(scores[k] - 2 / 3) < guard) {
      scores[k] = (yield* direct(z, n, start + k, 1, high, grid))[0];
    }
    if (((k + 1) * bins) % BLOCK < bins) yield;
  }
  return scores;
}

// The sorted positive bank is validated by the streaming decoder. Apply
// the strict rank cut before rounding so even coincident ranks contribute.
export function* sweep(z, start, length, high, bits = 19) {
  if (
    !Number.isSafeInteger(start) ||
    start < 2 ||
    !Number.isSafeInteger(length) ||
    length < 1 ||
    !Number.isSafeInteger(start + length) ||
    !Number.isFinite(high) ||
    high <= 0 ||
    !Number.isInteger(bits) ||
    bits < 6 ||
    bits > 19
  )
    throw new RangeError('Invalid spectral block');
  let n = 0,
    end = z.length;
  while (n < end) {
    const m = Math.floor((n + end) / 2);
    if (z[m] < high) n = m + 1;
    else end = m;
  }
  const grid = 2 ** bits;
  const a = Math.log(start),
    b = Math.log(start + length - 1);
  const u = (a + b) / 2,
    span = Math.max(u - a, b - u);
  const bins = Math.ceil(high * span * (32 / 3));
  if (length <= 2 || !bins || n * length < BLOCK || high * grid >= 2 ** 42) {
    return yield* direct(z, n, start, length, high, grid);
  }
  if (bins > BLOCK || bins > n / 3) {
    // For broad time intervals, keep the moment table bounded and avoid
    // spending more time reading bins than summing the original frequencies.
    const half = Math.floor(length / 2);
    const scores = new Float64Array(length);
    scores.set(yield* sweep(z, start, half, high, bits));
    yield;
    scores.set(yield* sweep(z, start + half, length - half, high, bits), half);
    return scores;
  }
  return yield* moments(z, n, start, length, high, grid, u, span, bins);
}

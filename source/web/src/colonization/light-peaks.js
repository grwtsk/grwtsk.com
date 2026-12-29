import { coherenceLength } from './light-scale.js';

// F(d) = sum exp(i γ (1+d)) / sqrt(N). Resolve |F|² on the same unit
// path as the color front. The coherence window attenuates a beat of frequency
// Δ by exp(-σ²Δ²/2), even when both contributing ordinates are enormous.
// Work in the difference spectrum so there is no carrier sampling or aliasing.
const turn = 2 * Math.PI;
const halfTurn = Math.PI / 2;

// Bin each Δ around the nearest multiple of 2π. On x=d-1/2 the residual
// exponent has magnitude <= π/2. Retain its Taylor moments to roundoff.
// This groups millions of beats without rounding their phases or frequencies.
function expansionLength() {
  let count = 1, error = halfTurn;
  while (error > Number.EPSILON) error *= halfTurn / ++count;
  return count;
}
const terms = expansionLength();
const stride = 2 * terms;

function spectrum(heights) {
  const n = heights.length, sigma = coherenceLength(heights);
  // Bound the entire discarded Gaussian tail by machine epsilon.
  const limit = sigma ? Math.min(heights[n - 1] - heights[0],
    Math.sqrt(2 * Math.log(n * n / Number.EPSILON)) / sigma) : 0;
  const bins = new Float64Array((1 + Math.round(limit / turn)) * stride);
  let last = 0, mass = 0, moment = 0;
  for (let j = 1; j < n; j++) {
    for (let i = j - 1; i >= 0; i--) {
      const gap = heights[j] - heights[i];
      if (gap > limit) break;
      const weight = Math.exp(-0.5 * (sigma * gap) ** 2);
      // For a source with all relative phases aligned, the normalized
      // beat autocorrelation has curvature -moment/mass at zero lag.
      if (gap > 0) {
        mass += weight;
        moment += weight * gap * gap;
      }
      const k = Math.round(gap / turn), delta = gap - k * turn;
      const real = weight * Math.cos(1.5 * gap), imag = weight * Math.sin(1.5 * gap);
      last = Math.max(k, last);
      let factor = 1;
      for (let p = k * stride, l = 0; l < terms; p += 2, l++) {
        bins[p] += real * factor;
        bins[p + 1] += imag * factor;
        factor *= delta;
      }
    }
  }

  // Upper bound on the third derivative of the sum. For |x| <= 1/2
  // each differentiation of x^l exp(i k 2πx) costs at most (2l + 2πk).
  let third = 0;
  for (let k = 0; k <= last; k++) {
    let scale = 2 / n;
    for (let p = k * stride, l = 0; l < terms; l++, p += 2) {
      bins[p] *= scale;
      bins[p + 1] *= scale;
      const magnitude = Math.hypot(bins[p], bins[p + 1]);
      third += magnitude * 0.5 ** l * (turn * k + 2 * l) ** 3;
      scale /= l + 1;
    }
  }

  function evaluate(d) {
    const x = d - 0.5, c = Math.cos(turn * x), s = Math.sin(turn * x);
    let value = 0, slope = 0, cos = 1, sin = 0;
    for (let k = 0; k <= last; k++) {
      let r = 0, i = 0, dr = 0, di = 0;
      for (let p = (k + 1) * stride - 2; p >= k * stride; p -= 2) {
        const a = -i - x * di;
        di = r + x * dr;
        dr = a;
        const b = bins[p] - x * i;
        i = bins[p + 1] + x * r;
        r = b;
      }
      value += cos * r - sin * i;
      slope += cos * (dr - turn * k * i) - sin * (di + turn * k * r);
      const tmp = cos * c - sin * s;
      sin = sin * c + cos * s;
      cos = tmp;
    }
    return { d, value, slope };
  }
  return { evaluate, third, bandwidth: mass ? Math.sqrt(moment / mass) : 0 };
}

// Isolate stationary points, including pairs hidden between slopes of the
// same sign. The derivative differs from its chord by at most M₃ h²/8.
// A secant steeper than M₃ h/2 proves monotonicity on that interval.
function extrema({ evaluate, third }) {
  const tolerance = 1e-10;
  const start = evaluate(0), end = evaluate(1), points = [start];
  function visit(a, b) {
    const width = b.d - a.d, bend = third * width * width;
    const same = (a.slope > 0) === (b.slope > 0);
    if (same && Math.min(Math.abs(a.slope), Math.abs(b.slope)) > bend / 8) return;
    if (Math.abs(b.slope - a.slope) > bend / 2 || width <= tolerance) {
      if (same) return;
      // Bisect down to the position tolerance. A root coinciding with
      // an endpoint belongs to that bud, never to a second emitter.
      while (b.d - a.d > tolerance) {
        const mid = evaluate((a.d + b.d) / 2);
        if ((mid.slope > 0) === (a.slope > 0)) a = mid;
        else b = mid;
      }
      const d = Math.fround((a.d + b.d) / 2);
      if (d > points.at(-1).d + tolerance && d < 1) points.push(evaluate(d));
      return;
    }
    const mid = evaluate((a.d + b.d) / 2);
    visit(a, mid);
    visit(mid, b);
  }
  if (third) visit(start, end);
  points.push(end);
  return points;
}

// The two adjacent valleys bound a single lobe. The higher valley or
// the incoherent background, whichever is brighter, is its base. Locate
// both half-prominence crossings on the continuous field before packing.
function halfHeight(evaluate, high, low, level) {
  while (Math.abs(high - low) > 1e-10) {
    const mid = (high + low) / 2;
    if (evaluate(mid).value > level) high = mid;
    else low = mid;
  }
  return (high + low) / 2;
}

export function lightPeaks(heights) {
  const n = heights.length;
  if (!n) return { source: [0, 0], knots: [0, 0, 0, 1, 0, 0], bandwidth: 0,
    flanks: [], energy: 0, count: 0 };
  heights.sort();
  const beats = spectrum(heights), points = extrema(beats);
  let energy = 0;
  const knots = [], source = [], flanks = [];
  // Evaluate the actual carrier at the stored position. That preserves
  // its phase for counterpropagating colors, even for large ordinates.
  for (let i = 0; i < points.length; i++) {
    const { d, value } = points[i];
    energy += value * value;
    // Every dark knot has zero amplitude. Its phase is immaterial, and
    // omitting a dark knot between two dark neighbors changes no span.
    if (d > 0 && d < 1 && value <= 0) {
      if (points[i - 1].value > 0 || points[i + 1].value > 0) knots.push(d, value, 0);
      continue;
    }
    if (i && i + 1 < points.length) {
      const a = points[i - 1], b = points[i + 1];
      const base = Math.max(0, a.value, b.value);
      if (value > base) {
        const half = (value + base) / 2;
        flanks.push(knots.length / 3, halfHeight(beats.evaluate, d, a.d, half),
          halfHeight(beats.evaluate, d, b.d, half));
      }
    }
    let x = 0, y = 0;
    for (let j = 0; j < n; j++) {
      const angle = heights[j] * (1 + d);
      x += Math.cos(angle);
      y += Math.sin(angle);
    }
    if (!d) source.push(x / Math.sqrt(n), y / Math.sqrt(n));
    knots.push(d, value, Math.atan2(y, x));
  }
  return { source, knots, bandwidth: beats.bandwidth, flanks, energy, count: points.length };
}

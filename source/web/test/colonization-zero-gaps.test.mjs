import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gapCDF, gapSpectrum } from '../src/colonization/zero-gaps.js';

// Independent quadrature of the two-level beta=2 Wigner density.
// This is a spacing benchmark, not the full GUE spacing distribution.
function wigner(s) {
  const density = x => 32 / Math.PI ** 2 * x * x * Math.exp(-4 * x * x / Math.PI);
  const n = 2000, h = s / n;
  let sum = density(0) + density(s);
  for (let i = 1; i < n; i++) sum += (i % 2 ? 4 : 2) * density(h * i);
  return sum * h / 3;
}

test('unfolding removes the smooth count, normalizes the mean and compares both sides of jumps', () => {
  const heights = [14, 19, 20, 24, 37, 42];
  const spectrum = gapSpectrum(heights);
  const count = heights.map(h => h / (2 * Math.PI) * Math.log(h / (2 * Math.PI * Math.E)));
  const gaps = count.slice(1).map((x, i) => x - count[i]);
  const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  assert.ok(Math.abs(spectrum.rawMean - mean) < 1e-14);
  const sorted = gaps.map(g => g / mean).sort((a, b) => a - b);
  let distance = 0;
  for (const [i, s] of sorted.entries()) {
    const p = wigner(s);
    distance = Math.max(distance, p - i / gaps.length, (i + 1) / gaps.length - p);
  }
  assert.ok(Math.abs(spectrum.wignerKS - distance) < 1e-12);
  const point = gapSpectrum([14, 21]);
  assert.equal(point.maxError, 0);
  assert.equal(gapCDF(point, 0.99), 0);
  assert.equal(gapCDF(point, 1), 1);
  for (const invalid of [[], [14], [14, 14], [23, 14], [14, Infinity], [NaN, 23], [1, 2]])
    assert.throws(() => gapSpectrum(invalid), RangeError);
});

test('the compact monotone CDF tracks every normalized gap in the production stream', t => {
  const bytes = readFileSync(new URL('../.generated/prime-ordinates.bin', import.meta.url));
  assert.equal(bytes.length, 18_000_000);
  const heights = new Float64Array(bytes.length / 3);
  let ticks = 0;
  for (let i = 0; i < heights.length; i++)
    heights[i] = (ticks += bytes.readUIntLE(3 * i, 3)) / 2 ** 19;
  const packed = JSON.stringify(gapSpectrum(heights));
  assert.ok(Buffer.byteLength(packed) < 6000);
  const spectrum = JSON.parse(packed);
  const { count, min, max, rawMean, variance, wignerKS, maxError, x, rank } = spectrum;
  assert.equal(count, 5_999_999);
  assert.ok(Math.abs(rawMean - 1) < 1e-6);
  assert.ok(Math.abs(variance - 0.16749) < 1e-5);
  assert.ok(Math.abs(wignerKS - 0.010777) < 1e-6);
  assert.ok(maxError < 0.00006);
  assert.ok(min > 0 && max > 3);
  assert.equal(gapCDF(spectrum, -1), 0);
  assert.equal(gapCDF(spectrum, min), 0);
  assert.equal(gapCDF(spectrum, max), 1);
  assert.equal(gapCDF(spectrum, Infinity), 1);
  let last = 0;
  for (let i = 1; i < x.length; i++) {
    assert.ok(x[i] > x[i - 1] && rank[i] > rank[i - 1]);
    for (let k = 1; k < 100; k++) {
      const y = gapCDF(spectrum, x[i - 1] + k / 100 * (x[i] - x[i - 1]));
      assert.ok(y >= last && y <= rank[i] / count);
      last = y;
    }
    assert.equal(gapCDF(spectrum, x[i]), rank[i] / count);
  }
  // Independently rank all consecutive spacings after removing the smooth
  // term. Reuse the input buffer here to avoid an extra six-million array.
  let previous = 0;
  for (let i = 0; i < heights.length; i++) {
    const v = heights[i] / (2 * Math.PI), unfolded = v * (Math.log(v) - 1);
    if (i) heights[i - 1] = (unfolded - previous) / rawMean;
    previous = unfolded;
  }
  const spacings = heights.subarray(0, count).sort();
  let error = 0;
  for (let i = 0; i < count; i++) {
    const p = gapCDF(spectrum, spacings[i]);
    error = Math.max(error, p - i / count, (i + 1) / count - p);
  }
  assert.equal(error, maxError);
  checkBulk(spectrum, spacings, t);
  t.diagnostic(JSON.stringify({ count, knots: x.length, bytes: packed.length, maxError, wignerKS }));
});

// Numerical bulk GUE comparison only. Bornemann, Eqs. (2.6), (2.14)
// and §4.6.2, https://arxiv.org/pdf/0904.1581. At unit mean spacing
// the gap probability E(s) has E'(0) = -1 and spacing density E''(s).
// Therefore the nearest-neighbor CDF is 1 + E'(s).
function bulkGUE(n) {
  // Gauss–Legendre nodes and square roots of weights on [0,1].
  const x = new Float64Array(n), w = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let z = Math.cos(Math.PI * (i + 0.75) / (n + 0.5));
    for (let k = 0; k < 20; k++) {
      let p = 1, q = 0;
      for (let j = 1; j <= n; j++)
        [p, q] = [((2 * j - 1) * z * p - (j - 1) * q) / j, p];
      const derivative = n * (q - z * p) / (1 - z * z);
      if (Math.abs(p / derivative) < Number.EPSILON) {
        x[i] = (1 + z) / 2;
        w[i] = 1 / (Math.sqrt(1 - z * z) * Math.abs(derivative));
        break;
      }
      z -= p / derivative;
    }
    assert.ok(w[i] > 0, 'Legendre root failed to converge');
  }
  const L = Array.from(x, () => new Float64Array(n));
  const u = new Float64Array(n), v = new Float64Array(n);
  return s => {
    // Map (0,s) to (0,1) so K = sin(πs(x-y))/(π(x-y)).
    // A = I-K = LLᵀ has A' = -uuᵀ-vvᵀ by the cosine difference rule.
    // Jacobi's formula gives E' = -det(A)(|L⁻¹u|²+|L⁻¹v|²).
    let determinant = 1, norm = 0;
    for (let i = 0; i < n; i++) {
      u[i] = w[i] * Math.cos(Math.PI * s * x[i]);
      v[i] = w[i] * Math.sin(Math.PI * s * x[i]);
      for (let j = 0; j <= i; j++) {
        const d = Math.PI * (x[i] - x[j]);
        let a = i === j ? 1 - s * w[i] ** 2 : -w[i] * w[j] * Math.sin(s * d) / d;
        for (let k = 0; k < j; k++) a -= L[i][k] * L[j][k];
        if (i === j) {
          assert.ok(a > 0);
          determinant *= a;
          L[i][i] = Math.sqrt(a);
          u[i] /= L[i][i];
          v[i] /= L[i][i];
        } else {
          L[i][j] = a / L[j][j];
          u[i] -= L[i][j] * u[j];
          v[i] -= L[i][j] * v[j];
        }
      }
      norm += u[i] ** 2 + v[i] ** 2;
    }
    return 1 - determinant * norm;
  };
}

function checkBulk(spectrum, spacings, t) {
  const coarse = bulkGUE(16), fine = bulkGUE(24);
  let gridDistance = 0, at = 0, refinement = 0, previous = 0, rawDistance = 0, rank = 0;
  for (let i = 0; i <= 4000; i++) {
    const s = i / 1000, p = fine(s);
    assert.ok(p >= previous - 1e-14 && p <= 1);
    previous = p;
    refinement = Math.max(refinement, Math.abs(p - coarse(s)));
    while (rank < spacings.length && spacings[rank] <= s) rank++;
    rawDistance = Math.max(rawDistance, Math.abs(rank / spacings.length - p));
    const distance = Math.abs(gapCDF(spectrum, s) - p);
    if (distance > gridDistance) { gridDistance = distance; at = s; }
  }
  t.diagnostic(JSON.stringify({ bulkGUE: { gridDistance, at, rawDistance, refinement, cdfAtOne: fine(1) } }));
  // On this 0.001 grid the fitted curve differs by about 0.01229 at
  // s=0.674. The quadrature check measures numerical convergence only.
  // Allow the full fit error when comparing the two empirical results.
  assert.ok(refinement < 1e-12);
  assert.ok(Math.abs(gridDistance - 0.01229) < 0.0001);
  assert.ok(Math.abs(gridDistance - rawDistance) <= spectrum.maxError);
  assert.ok(previous > 1 - 1e-7);
}

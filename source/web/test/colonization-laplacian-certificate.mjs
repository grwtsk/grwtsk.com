// The eigensolver supplies candidate numbers only. All inequalities
// certifying the spectrum and the unscaled histories use exact integers.
import assert from 'node:assert/strict';
import { collisionSpectrum } from '../src/colonization/laplacian.js';

const S = 2n ** 54n;
const fixed = x => BigInt(Math.round(x * Number(S)));
const square = x => x * x;
const dot = (a, b) => a.reduce((sum, x, k) => sum + x * b[k], 0n);

function witnesses(targets) {
  const { labels, matrix, spectrum } = collisionSpectrum(targets);
  const index = new Map(labels.map((p, i) => [p, i]));
  const weights = labels.map(() => labels.map(() => 0n));
  for (const { label, partner, weight } of targets)
    weights[index.get(label)][index.get(partner)] = BigInt(weight);
  const d = weights.map(row => row.reduce((a, b) => a + b));
  const B = matrix.map(row => Array.from(row, fixed));
  assert.equal(B.length, 126);
  assert.equal(spectrum.length, B.length);
  // Check |B/S - L| entrywise by squaring positive quantities. Thus
  // the operator error is at most the Frobenius bound 126/S < 10^-14.
  for (let i = 0; i < B.length; i++) {
    assert.equal(B[i][i], S);
    for (let j = 0; j < i; j++) {
      const a = -B[i][j], w = weights[i][j], product = d[i] * d[j];
      assert.equal(weights[j][i], w);
      assert.equal(B[j][i], -a);
      assert.ok(w > 0n && a > 0n);
      assert.ok(square(a - 1n) * product <= square(S * w));
      assert.ok(square(S * w) <= square(a + 1n) * product);
    }
  }
  let previous;
  const axes = [];
  for (const [k, { u, value }] of spectrum.entries()) {
    const X = Array.from(u, fixed), m = fixed(value), norm2 = dot(X, X);
    assert.ok(square(S - 18000n) < norm2 && norm2 < square(S + 18000n));
    if (k) assert.ok((m - previous) * 250000n > S);
    // The displayed modes have a larger separation from both neighbors.
    if (k && k <= 4) assert.ok((m - previous) * 10000n > S);
    previous = m;
    const r = B.map((row, i) => dot(row, X) - m * X[i]);
    assert.ok(dot(r, r) * 10n ** 28n < square(S) * norm2);
    // Each interval of radius 2e-14 about m/S contains an eigenvalue.
    // The 126 disjoint intervals exhaust the dimension, including zero.
    if (k < 1 || k > 3) continue;
    const cube = X.reduce((sum, x) => sum + x ** 3n, 0n);
    const oriented = cube < 0n ? X.map(x => -x) : X;
    assert.ok((cube < 0n ? -cube : cube) * 2000n > S ** 3n);
    axes.push(oriented);
  }
  return new Map(labels.map((p, i) => [p, axes.map(u => u[i])]));
}

export function certifySpatialSeparation({ targets, nodes, votes, buds }, catalog) {
  const U = witnesses(targets);
  assert.deepEqual(new Set(catalog.primes), new Set(U.keys()));
  // Integer division introduces less than 1/S per coordinate per
  // averaging stage. The second average does not amplify the first.
  const paths = [], points = [];
  for (const [i, { parent }] of nodes.entries()) {
    if (parent < 0) {
      paths.push({ depth: 0n, sum: [0n, 0n, 0n] });
      continue;
    }
    const prev = paths[parent], depth = prev.depth + 1n;
    let mass = 0n;
    const g = [0n, 0n, 0n];
    for (const { label, partner, splitPairs } of votes[i]) {
      const p = U.get(label), q = U.get(partner), s = BigInt(splitPairs);
      mass += s;
      for (let k = 0; k < 3; k++) g[k] += s * (p[k] - q[k]);
    }
    const sum = prev.sum.map((x, k) => x + g[k] / mass);
    paths.push({ depth, sum });
    if (buds.has(i)) points.push(sum.map(x => x / depth));
  }
  assert.equal(points.length, catalog.budCount);
  // For each mode the true unit vector is within 3e-10 of the witness.
  // The two weighted means preserve the bound on directed differences.
  // The measured separation exceeds 1e-4 before compactification.
  let least = square(S);
  for (const [i, [x, y, z]] of points.entries()) {
    for (let j = 0; j < i; j++) {
      const [a, b, c] = points[j];
      const dist2 = square(x - a) + square(y - b) + square(z - c);
      if (dist2 < least) least = dist2;
    }
  }
  assert.ok(least * 10n ** 8n > square(S));
}

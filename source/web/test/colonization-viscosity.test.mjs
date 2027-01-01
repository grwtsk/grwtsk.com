import assert from 'node:assert/strict';
import test from 'node:test';
import { diffuseMetric } from '../src/colonization/viscosity.js';

const n = 8, size = n ** 3;
const field = f => Array.from({ length: 3 }, (_, a) =>
  Float64Array.from({ length: size }, (_, i) => f(a, i)));
const neighbor = dir => field((a, i) => {
  const stride = n ** a;
  const x = Math.floor(i / stride) % n;
  return i + ((x + dir + n) % n - x) * stride;
});
const prev = neighbor(-1), next = neighbor(1);
const z = i => Math.floor(i / (n * n));
function metric(psi) {
  const beta = field((a, i) => Math.sqrt(1 - psi(i) - psi(prev[a][i])));
  const rate = field((a, i) => Math.sqrt(1 + psi(i) + psi(prev[a][i])) / beta[a][i]);
  return { beta, rate, volume: field((a, i) => beta[a][i] ** 3) };
}
const curved = metric(i => 0.02 * Math.sin(2 * Math.PI * z(i) / n));
function smooth(v, m, coefficient) {
  const out = field(() => NaN);
  diffuseMetric(v.map(axis => axis.slice()), out, coefficient, m, prev, next);
  return out;
}
function inner(u, v, m) {
  let value = 0;
  for (let a = 0; a < 3; a++) {
    for (let i = 0; i < size; i++) value += u[a][i] * v[a][i] * m.volume[a][i];
  }
  return value;
}

test('uniform conformal diffusion has the six-neighbor Fourier symbol scaled by α/β²', () => {
  const v = field((a, i) => Math.cos(2 * Math.PI * ((a + 1) * (i % n) + z(i)) / n));
  for (const psi of [0, -0.02, 0.02]) {
    const out = smooth(v, metric(() => psi), 0.1);
    const speed = Math.sqrt(1 + 2 * psi) / (1 - 2 * psi);
    for (let a = 0; a < 3; a++) {
      const symbol = 4 * (Math.sin(Math.PI * (a + 1) / n) ** 2 + Math.sin(Math.PI / n) ** 2);
      for (let i = 0; i < size; i++)
        assert.ok(Math.abs(out[a][i] - (1 - 0.1 * speed * symbol) * v[a][i]) < 2e-14);
    }
  }
});

test('the connection dissipates a constant local vector across curved layers, including the seam', () => {
  // For e_x only ∇_x v_z is nonzero. For e_z both ∇_x v_x and ∇_y v_y contribute.
  for (const axis of [0, 2]) {
    const v = field(a => Number(a === axis));
    const out = smooth(v, curved, 0.1);
    const { beta, rate } = curved;
    let loss = 0;
    for (let i = 0; i < size; i++) {
      const a = 2 - axis;
      const hi = beta[axis][i], lo = beta[axis][axis ? next[2][i] : prev[2][i]];
      const gradient = 2 * (hi - lo) / (hi + lo);
      loss += (axis ? 2 : 1) * rate[a][i] * beta[a][i] ** 2 * gradient ** 2;
    }
    const difference = field((a, i) => v[a][i] - out[a][i]);
    assert.ok(loss > 0);
    assert.ok(Math.abs(inner(v, difference, curved) - 0.1 * loss) < 1e-12);
  }
});

test('the metric-weighted operator is self-adjoint and stable at the flat CFL limit', () => {
  const m = metric(i => 0.045 * Math.cos(0.2 * i) + 0.035 * Math.sin(0.79 * i));
  const u = field((a, i) => Math.sin(i * 1.1 + a)), v = field((a, i) => Math.cos(i * 1.1 - a));
  assert.ok(Math.abs(inner(u, smooth(v, m, 0.06), m) - inner(smooth(u, m, 0.06), v, m)) < 1e-11);
  const checker = field((a, i) => (-1) ** (a + i + Math.floor(i / n) + z(i)));
  for (const geometry of [m, metric(() => 0.08)]) for (const input of [u, checker]) {
    const result = smooth(input, geometry, 1 / 6);
    assert.ok(inner(result, result, geometry) < inner(input, input, geometry));
  }
});

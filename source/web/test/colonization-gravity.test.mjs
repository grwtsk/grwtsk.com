import assert from 'node:assert/strict';
import test from 'node:test';
import { createGravity } from '../src/colonization/gravity.js';
import { poisson, width } from '../src/colonization/poisson.js';

const near = (x, y, tolerance = 1e-11) =>
  assert.ok(Math.abs(x - y) < tolerance, `${x} differs from ${y}`);
const sum = a => a.reduce((total, v) => total + v, 0);
const center = (i, n) => (i + 0.5) * width / n - width / 2;

test('cloud-in-cell gravity conserves mass and solves the discrete periodic Poisson equation', () => {
  for (const n of [7, 8, 16]) {
    const h = width / n, field = createGravity(n, 0.75, poisson(n, h));
    field.begin();
    field.deposit(0.13, 0.3, 0.26, 0.07);
    field.deposit(-1.24, 1.24, -1.28, 0.13);
    field.solve();
    near(field.mass, 0.2);
    near(sum(field.density) * h ** 3, field.mass);
    near(sum(field.potential) / n ** 3, 0);
    const index = (x, y, z) => (x + n) % n + n * ((y + n) % n) + n ** 2 * ((z + n) % n);
    const phi = (x, y, z) => field.potential[index(x, y, z)];
    for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const laplacian = (phi(x - 1, y, z) + phi(x + 1, y, z) +
        phi(x, y - 1, z) + phi(x, y + 1, z) + phi(x, y, z - 1) + phi(x, y, z + 1)
        - 6 * phi(x, y, z)) / h ** 2;
      near(laplacian, 4 * Math.PI * field.strength * (field.density[index(x, y, z)] - field.mass / width ** 3));
    }
  }
});

test('one density mode reproduces the analytic potential and centered acceleration on every axis', () => {
  const n = 8, field = createGravity(n), h = field.spacing, angle = 2 * Math.PI / n;
  const amplitude = -4 * Math.PI * 0.25 / (4 * (Math.sin(angle / 2) / h) ** 2);
  for (let axis = 0; axis < 3; axis++) {
    field.begin();
    for (let j = 0; j < n ** 3; j++) {
      const ijk = [j % n, Math.floor(j / n) % n, Math.floor(j / n ** 2)];
      field.deposit(...ijk.map(i => center(i, n)), h ** 3 * (1 + 0.25 * Math.cos(angle * ijk[axis])));
    }
    field.solve();
    for (let i = 0; i < n; i++) {
      const j = i * n ** axis;
      near(field.potential[j], amplitude * Math.cos(angle * i));
      for (let k = 0; k < 3; k++)
        near(field.acceleration[k][j], k === axis ? amplitude * Math.sin(angle * i) * Math.sin(angle) / h : 0);
    }
  }
});

test('a solitary mass exerts no force on itself, including at seams and off cell centers', () => {
  const field = createGravity(9);
  for (const p of [[0, 0, 0], [0.47, -0.53, 0.29], [1.23, -1.22, 1.26]]) {
    field.begin();
    field.deposit(...p, 1);
    field.solve();
    const g = new Float64Array(3);
    assert.equal(field.sample(...p, g), g);
    near(Math.hypot(...g), 0);
    assert.ok(field.potential.some(v => v < 0));
  }
});

test('the pair force is attractive, equal and opposite, and scales with both masses and strength', () => {
  const a = [0.137, -0.372, 0.41], b = [0.428, -0.221, -0.14];
  const forces = (m, n, strength = 1) => {
    const field = createGravity(16, strength);
    field.deposit(...a, m);
    field.deposit(...b, n);
    field.solve();
    const left = field.sample(...a, []).map(v => m * v);
    const right = field.sample(...b, []).map(v => n * v);
    for (let k = 0; k < 3; k++) {
      near(left[k], -right[k]);
      assert.ok(left[k] * (b[k] - a[k]) > 0);
    }
    return left;
  };
  const baseline = forces(1, 2);
  for (const other of [forces(2, 2), forces(1, 4), forces(1, 2, 2)])
    for (let k = 0; k < 3; k++) near(other[k], 2 * baseline[k]);
});

test('an integer grid translation preserves the field through periodic seams', () => {
  const field = createGravity(12);
  function moved(offset) {
    const translate = p => p.map((x, k) => x + offset[k] * field.spacing);
    field.begin();
    field.deposit(...translate([1.2, -1.2, 0.425]), 0.5);
    field.deposit(...translate([0.2, 0.55, 0.75]), 1);
    field.solve();
    return field.sample(...translate([-1.05, 1.22, 0.4]), []);
  }
  const g = moved([0, 0, 0]);
  assert.ok(g[0] < 0 && g[1] > 0);
  for (const offset of [[2, -3, 4], [-12, 12, 24]])
    moved(offset).forEach((v, k) => near(v, g[k]));
});

test('empty, disabled and uniform sources give no force and rewind clears the old field', () => {
  const field = createGravity(8);
  field.deposit(0.2, -0.31, 0.55, 1);
  field.solve();
  assert.ok(field.acceleration[0].some(Boolean));
  field.begin();
  field.deposit(0.2, -0.31, 0.55, 0);
  field.solve();
  assert.equal(field.mass, 0);
  for (const a of [field.density, field.potential, ...field.acceleration]) assert.ok(a.every(v => v === 0));
  const disabled = createGravity(8, 0);
  disabled.deposit(0.2, -0.31, 0.55, 1);
  disabled.solve();
  assert.equal(disabled.mass, 1);
  assert.ok(disabled.potential.every(v => v === 0));
  for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) for (let z = 0; z < 8; z++)
    field.deposit(center(x, 8), center(y, 8), center(z, 8), field.spacing ** 3);
  field.solve();
  for (const a of [field.potential, ...field.acceleration]) assert.ok(a.every(v => Math.abs(v) < 1e-12));
});

test('gravity validates its grid, strength, positions and masses', () => {
  for (const n of [3, 9.5, 65, NaN]) assert.throws(() => createGravity(n), RangeError);
  for (const strength of [-1, NaN, Infinity]) assert.throws(() => createGravity(8, strength), RangeError);
  const field = createGravity();
  for (const m of [-1, NaN, Infinity, '1', null]) assert.throws(() => field.deposit(0, 0, 0, m), RangeError);
  assert.throws(() => field.deposit(0, Infinity, 0, 1), RangeError);
  assert.equal(field.mass, 0);
});

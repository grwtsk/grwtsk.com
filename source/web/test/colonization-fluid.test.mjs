import assert from 'node:assert/strict';
import test from 'node:test';
import { createFluid } from '../src/colonization/fluid.js';

const dt = 1 / 60;
const omega = [0.5, 1.1, -0.6], point = [0.55, 0.32, 0.12], still = [0, 0, 0];
const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));

test('the first impulse converges to the local angular drive as the grid is refined', () => {
  // At rest only f = 8χ(r)(Ω × x) contributes. The continuum divergence
  // of this tangential force vanishes because the cutoff is radial.
  const [a, b, c] = omega, [x, y, z] = point;
  const expected = [b * z - c * y, c * x - a * z, a * y - b * x].map(v => 8 * dt * v);
  function error(cells) {
    const fluid = createFluid({ cells });
    fluid.step(dt, omega);
    return distance(fluid.sample(point, []), expected);
  }
  const coarse = error(8), fine = error(16);
  assert.ok(fine < coarse / 4 && fine < 1e-4);
});

test('each ambient band drives a transverse oscillation with no net momentum', () => {
  const cells = 8, h = 2.5 / cells;
  for (let k = 0; k < 3; k++) {
    const fluid = createFluid({ cells });
    const bands = still.slice();
    bands[k] = 0.75;
    assert.equal(fluid.step(dt, still, still), false);
    assert.ok(fluid.step(dt, still, bands));
    const { before, after, energy } = fluid.diagnostics();
    assert.ok(before < 1e-12 && after < 1e-12 && energy > 0);
    const frequency = (k + 1) * Math.sqrt(3.5 / 0.08);
    const sum = [0, 0, 0];
    for (let i = 0; i < cells ** 3; i++) {
      const x = still.map((_, j) => (Math.floor(i / cells ** j) % cells + 0.5) * h - 1.25);
      const velocity = fluid.sample(x, []);
      const mode = Math.sin(2 * Math.PI * x[(k + 1) % 3] / 2.5);
      const expected = bands.map(level => level * mode * Math.sin(frequency * dt) / frequency);
      assert.ok(distance(velocity, expected) < 1e-14);
      for (let j = 0; j < 3; j++) sum[j] += velocity[j];
    }
    assert.ok(Math.hypot(...sum) < 1e-13);
    const start = fluid.sample(point, [])[k];
    fluid.step(Math.PI / frequency - dt, still, bands);
    assert.ok(start * fluid.sample(point, [])[k] < 0);
  }
});

test('ambient forcing is substepped with rotation and silence leaves rotation unchanged', () => {
  const one = createFluid(), many = createFluid();
  for (const bands of [undefined, [1, 0.25, 0.5], still]) {
    one.step(0.1, omega, bands);
    for (let i = 0; i < 6; i++) many.step(dt, omega, bands ?? still);
    assert.ok(distance(one.sample(point, []), many.sample(point, [])) < 1e-12);
    assert.ok(one.diagnostics().after < 1e-12);
  }
  for (const invalid of [[], [0, 0, NaN], [1.1, 0, 0], [0, -1, 0]])
    assert.throws(() => one.step(dt, still, invalid), RangeError);
});

test('pressure removes divergence across all cell faces, including the periodic seams', () => {
  const cells = 8, h = 2.5 / cells;
  const fluid = createFluid({ cells });
  fluid.step(0.25, omega);
  const { before, after, rmsPressure } = fluid.diagnostics();
  assert.ok(before > 0.01 && rmsPressure > 0.01 && after < 1e-12);
  // Recompute the flux balance independently through the public sampler.
  for (let i = 0; i < cells ** 3; i++) {
    const center = [0, 1, 2].map(k => (Math.floor(i / cells ** k) % cells + 0.5) * h - 1.25);
    let flux = 0;
    for (let axis = 0; axis < 3; axis++) {
      const face = center.slice();
      face[axis] -= h / 2;
      flux -= fluid.sample(face, [])[axis];
      face[axis] += h;
      flux += fluid.sample(face, [])[axis];
    }
    assert.ok(Math.abs(flux / h) < 1e-12);
  }
  assert.ok(distance(fluid.sample(point, []), fluid.sample(point.map(x => x + 2.5), [])) < 1e-12);
});

test('nonlinear transport couples the axes and induces secondary flow', () => {
  function response(drive) {
    const fluid = createFluid({ cells: 8 });
    fluid.step(0.4, drive);
    return fluid.sample(point, []);
  }
  const full = response(omega);
  const independent = omega.map((_, i) => response(omega.map((v, j) => j === i ? v : 0)));
  const linear = full.map((_, k) => independent.reduce((sum, u) => sum + u[k], 0));
  assert.ok(distance(full, linear) > 0.01);
  const forward = response([0, 1, 0]), reverse = response([0, -1, 0]);
  assert.ok(forward[2] < 0 && reverse[2] > 0);
  assert.ok(Math.abs(forward[1]) > 1e-3);
});

test('viscosity damps the driven velocity field and motion decays after release', () => {
  function energy(viscosity) {
    const fluid = createFluid({ cells: 8, viscosity });
    fluid.step(0.4, omega);
    const driven = fluid.diagnostics().energy;
    fluid.step(0.8, still);
    assert.ok(fluid.diagnostics().energy < driven / 10);
    return driven;
  }
  assert.ok(energy(0.035) > energy(0.3));
});

test('fast drag, reversal and substeps preserve finite, divergence-free velocities', () => {
  const one = createFluid(), many = createFluid();
  for (const drive of [[20, 50, -30], [-25, -60, 40], still]) {
    one.step(0.1, drive);
    for (let i = 0; i < 6; i++) many.step(dt, drive);
    assert.ok(distance(one.sample(point, []), many.sample(point, [])) < 1e-12);
    const { after, energy } = one.diagnostics();
    assert.ok(after < 1e-10 && Number.isFinite(energy) && energy > 0);
  }
});

test('invalid inputs are rejected and an undriven fluid stays at rest', () => {
  assert.throws(() => createFluid({ cells: 2 }), RangeError);
  assert.throws(() => createFluid({ viscosity: 0 }), RangeError);
  const fluid = createFluid();
  assert.throws(() => fluid.step(-dt, omega), RangeError);
  assert.throws(() => fluid.step(dt, [0, NaN, 0]), RangeError);
  assert.equal(fluid.step(0, omega), false);
  assert.equal(fluid.step(dt, still), false);
  assert.deepEqual(fluid.sample(point, []), still);
  assert.equal(fluid.diagnostics().energy, 0);
});

test('batched reactions preserve impulse and use the transpose of the velocity sampler', () => {
  const cells = 8, h = 2.5 / cells;
  const points = [point, [-1.24, 1.247, -1.2], [1.26, -1.253, 1.3]];
  const impulses = [[0.003, 0.002, 0.001], [-0.001, 0.004, 0.002], [0.002, 0.003, -0.005]];
  const probe = createFluid({ cells });
  probe.step(0.2, omega);
  const sample = probe.exchange(points.length);
  const fluid = createFluid({ cells });
  const batch = fluid.exchange(points.length);
  let expectedWork = 0;
  for (const [i, p] of points.entries()) {
    batch.place(i, p, 0.5);
    sample.place(i, p, 0.5);
    const u = probe.sample(p, []);
    assert.ok(distance(sample.gather(i, []), u) < 1e-14);
    expectedWork -= u.reduce((sum, v, k) => sum + v * impulses[i][k], 0);
    batch.react(i, impulses[i]);
    assert.deepEqual(batch.gather(i, []), still, 'all buds see the original velocity');
  }
  assert.ok(batch.limit > 0 && Number.isFinite(batch.limit));
  batch.commit(dt);
  assert.equal(batch.limit, Infinity);
  const momentum = [0, 0, 0];
  let work = 0;
  for (let i = 0; i < cells ** 3; i++) {
    const p = [0, 1, 2].map(k => (Math.floor(i / cells ** k) % cells + 0.5) * h - 1.25);
    for (let k = 0; k < 3; k++) {
      p[k] -= h / 2;
      const dp = h ** 3 * fluid.sample(p, [])[k];
      momentum[k] += dp;
      work += dp * probe.sample(p, [])[k];
      p[k] += h / 2;
    }
  }
  for (let k = 0; k < 3; k++) {
    const sum = impulses.reduce((total, impulse) => total + impulse[k], 0);
    assert.ok(Math.abs(momentum[k] + sum) < 1e-15);
  }
  assert.ok(Math.abs(work - expectedWork) < 1e-15);
  assert.ok(fluid.diagnostics().after < 1e-12);
  assert.ok(fluid.step(dt, still), 'a reaction must wake a resting fluid');
});

test('opposite impulses at the same point cancel without residual forcing', () => {
  const fluid = createFluid({ cells: 8 }), batch = fluid.exchange(2);
  for (let i = 0; i < 2; i++) {
    batch.place(i, point, 1);
    batch.react(i, i ? omega.map(v => -v) : omega);
  }
  batch.commit(dt);
  assert.equal(fluid.diagnostics().energy, 0);
  assert.equal(fluid.step(dt, still), false);
});

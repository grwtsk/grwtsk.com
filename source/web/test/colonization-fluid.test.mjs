import assert from 'node:assert/strict';
import test from 'node:test';
import { createFluid } from '../src/colonization/fluid.js';
import { referenceTime } from '../src/colonization/dynamics.js';

const dt = 1 / 60;
const omega = [0.5, 1.1, -0.6], point = [0.55, 0.32, 0.12], still = [0, 0, 0];
const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));

test('a full stop removes drift, pending impulses and grid motion before the helix restarts', () => {
  const spin = 0.37, axialSpeed = -0.4, fluid = createFluid({ cells: 8, spin, axialSpeed });
  fluid.step(0.2, omega);
  const batch = fluid.exchange(1);
  batch.place(0, point, 1);
  batch.react(0, [0.1, 0.2, 0.3]);
  assert.ok(Number.isFinite(batch.limit) && fluid.diagnostics().energy > 0);
  fluid.stop();
  assert.deepEqual(fluid.sample(point, []), still);
  assert.deepEqual(batch.gather(0, []), still);
  assert.equal(batch.limit, Infinity);
  batch.commit(dt);
  assert.deepEqual(fluid.diagnostics(),
    { before: 0, after: 0, energy: 0, rmsPressure: 0, rmsProjectionPressure: 0 });
  fluid.step(0, omega);
  fluid.step(0.2, still, false);
  assert.deepEqual(fluid.sample(point, []), still);
  const full = [-spin * point[1], spin * point[0], axialSpeed];
  for (let i = 1; i <= 60; i++) {
    fluid.step(dt, still);
    const fraction = 1 - Math.exp(-i * dt / referenceTime);
    const expected = full.map(x => x * fraction);
    batch.place(0, point, 0);
    assert.ok(distance(batch.gather(0, []), expected) < 1e-14);
    assert.ok(distance(fluid.sample(point, []), expected) < 1e-14);
  }
});

test('the unperturbed helix is exact throughout the unit ball at any grid resolution', () => {
  for (const cells of [4, 9, 16]) for (const spin of [0, 0.37, -0.37]) {
    const fluid = createFluid({ cells, spin });
    const batch = fluid.exchange(1);
    assert.equal(fluid.step(2, still), true);
    for (const p of [still, point, [1, 0, 0], [0, -1, 0], [-0.6, 0.8, 0]]) {
      const expected = [-spin * p[1], spin * p[0], 1];
      assert.equal(distance(fluid.sample(p, []), expected), 0);
      batch.place(0, p, 0);
      assert.equal(distance(batch.gather(0, []), expected), 0);
    }
    assert.equal(fluid.diagnostics().after, 0);
    assert.ok(fluid.diagnostics().energy >= 0.5);
  }
  assert.throws(() => createFluid({ spin: NaN }), RangeError);
  assert.throws(() => createFluid({ axialSpeed: Infinity }), RangeError);
  assert.throws(() => createFluid({ spin: 0, axialSpeed: NaN }), RangeError);
});

test('signed axial speed and spin enter the background exactly once and resume together', () => {
  const cells = 8;
  for (const [spin, axialSpeed] of [[0.23, 0.5], [-0.23, -0.5], [0.23, 0], [0, -0.5], [0, 0]]) {
    const fluid = createFluid({ cells, spin, axialSpeed });
    assert.equal(fluid.step(dt, still, false), false);
    assert.deepEqual(fluid.sample(point, []), still);
    assert.equal(fluid.diagnostics().energy, 0);
    assert.equal(fluid.step(dt, still), Boolean(spin || axialSpeed));
    const expected = [-spin * point[1], spin * point[0], axialSpeed];
    const batch = fluid.exchange(1);
    batch.place(0, point, 1);
    assert.equal(distance(batch.gather(0, []), expected), 0);
    assert.equal(distance(fluid.sample(point, []), expected), 0);
    const planar = createFluid({ cells, spin, axialSpeed: 0 });
    const change = fluid.diagnostics().energy - planar.diagnostics().energy;
    assert.ok(Math.abs(change - axialSpeed ** 2 / 2) < 1e-14);
  }
});

test('reversing the current conjugates transport under a half turn around x', () => {
  const turn = ([x, y, z]) => [x, -y, -z];
  const forward = createFluid({ cells: 8, spin: 0.23, axialSpeed: 0.5 });
  const reverse = createFluid({ cells: 8, spin: -0.23, axialSpeed: -0.5 });
  for (const drive of [omega, still]) {
    forward.step(0.2, drive);
    reverse.step(0.2, turn(drive));
    assert.ok(distance(forward.sample(point, []), turn(reverse.sample(turn(point), []))) < 1e-12);
  }
});

test('a hold suspends both vortex components while manual stirring and projection remain active', () => {
  const spin = 0.37;
  const fluid = createFluid({ cells: 8, spin });
  const manual = createFluid({ cells: 8 });
  assert.equal(fluid.step(dt, still, false), false);
  assert.deepEqual(fluid.sample(point, []), still);
  assert.ok(fluid.step(dt, omega, false));
  manual.step(dt, omega);
  assert.deepEqual(fluid.sample(point, []), manual.sample(point, []));
  fluid.step(0.25, still);
  manual.step(0.25, still);
  assert.ok(fluid.sample(point, [])[2] > 0.9);
  assert.ok(fluid.diagnostics().after < 1e-12);
  // The vortex must advect the perturbation as well as move the buds.
  const base = [-spin * point[1], spin * point[0], 1];
  const disturbance = fluid.sample(point, []).map((v, k) => v - base[k]);
  assert.ok(distance(disturbance, manual.sample(point, [])) > 1e-4);
  for (const p of [point, [-1.25, 1.23, -1.22], [1.24, -1.25, 1]]) {
    const u = fluid.sample(p, []);
    assert.ok(distance(u, fluid.sample(p.map(x => x + 2.5), [])) < 1e-12);
    const batch = fluid.exchange(1);
    batch.place(0, p, 1);
    assert.ok(distance(u, batch.gather(0, [])) < 1e-14);
  }
});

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

test('an unforced periodic fluid keeps a uniform drift without a rotational brake', () => {
  const cells = 4, fluid = createFluid({ cells }), h = fluid.spacing;
  const batch = fluid.exchange(cells ** 3);
  const drift = [0.18, -0.12, 0.04], impulse = drift.map(v => -v * h ** 3);
  // Equal impulses at every cell center sum to the same velocity on
  // every face. Advection, viscosity and pressure all vanish here.
  for (let i = 0; i < cells ** 3; i++) {
    const p = [0, 1, 2].map(k => (Math.floor(i / cells ** k) % cells + 0.5 - cells / 2) * h);
    batch.place(i, p, 0);
    batch.react(i, impulse);
  }
  batch.commit(dt);
  assert.ok(distance(fluid.sample(point, []), drift) < 1e-14);
  fluid.step(0.25);
  assert.ok(distance(fluid.sample(point, []), drift) < 1e-14);
  fluid.step(dt, still);
  assert.ok(distance(fluid.sample(point, []), drift) > 1e-4, 'an explicit stationary target applies drag');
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

import assert from 'node:assert/strict';
import test from 'node:test';
import { lightSpeed, referenceTime } from '../src/colonization/dynamics.js';
import { createGravity } from '../src/colonization/gravity.js';
import { createSpacetime } from '../src/colonization/spacetime.js';
import { gapCDF, gapSpectrum } from '../src/colonization/zero-gaps.js';

// Synthetic increasing ordinates with several distinct short and long
// gaps. This fixture needs neither the production bank nor its histogram.
const heights = Float64Array.from({ length: 65 }, (_, i) => 200 + 1.6 * i + 0.8 * Math.sin(i * 1.7));
const spectrum = gapSpectrum(heights);
function near(v, expected) {
  if (!(Math.abs(v - expected) < 1e-11)) assert.fail(v + ' vs ' + expected);
}
const probe = [0.34, 0.02, -0.21];

function fixture() {
  const field = createGravity(8);
  const metric = createSpacetime(field, spectrum);
  metric.reset();
  function load() {
    field.begin();
    field.deposit(0.16, -0.15, 0.10, 0.12);
    field.solve();
  }
  return { field, metric, load };
}

function checkMetric(metric, position, potential) {
  const diagonal = new Float64Array(4).fill(NaN);
  assert.equal(metric.tensor(...position, diagonal), diagonal);
  const q = 2 * potential / lightSpeed ** 2;
  near(diagonal[0], -1 - q);
  const rate = metric.rate(...position);
  near(rate, Math.sqrt((1 + q) / (1 - q)));
  for (let k = 1; k <= 3; k++) {
    near(diagonal[k], 1 - q);
    // A null ray has ds² = 0 along every spatial axis.
    near(diagonal[0] + diagonal[k] * rate ** 2, 0);
  }
}

test('empty space is flat and reset immediately synchronizes the metric to the current source', () => {
  const { field, metric, load } = fixture();
  assert.ok(metric.potential instanceof Float64Array);
  assert.equal(metric.potential.length, field.cells ** 3);
  assert.ok(metric.potential.every(v => v === 0));
  checkMetric(metric, probe, 0);
  load();
  // Solving the source alone must not change an already sampled metric.
  assert.ok(metric.potential.every(v => v === 0));
  metric.reset();
  for (const [i, phi] of field.potential.entries()) {
    near(metric.potential[i], phi);
    const position = [1, field.cells, field.cells ** 2].map(stride =>
      (Math.floor(i / stride) % field.cells + 0.5) * field.spacing - field.width / 2);
    checkMetric(metric, position, phi);
  }
  assert.ok(metric.potential.some(v => v < 0) && metric.potential.some(v => v > 0));
});

test('potential and lens acceleration rise and clear according to the same causal gap distribution', () => {
  const { field, metric, load } = fixture();
  load();
  const steady = field.potential.slice(), acceleration = field.sample(...probe, []);
  const mass = field.mass;
  const scalar = field.value(...probe);
  assert.ok(Math.abs(scalar) > 1e-6);
  assert.ok(acceleration.every(v => Math.abs(v) > 1e-6));
  const measured = new Float64Array(3);
  const peak = steady.indexOf(Math.min(...steady));
  for (const clearing of [false, true]) {
    if (clearing) {
      field.begin();
      field.solve();
    }
    let previous = clearing ? 1 : 0, partial = false;
    const steps = Math.ceil(8 * spectrum.max) + 2, dt = referenceTime / 8;
    for (let step = 1; step <= steps; step++) {
      metric.advance(dt);
      const weight = gapCDF(spectrum, step * dt / referenceTime);
      const fraction = clearing ? 1 - weight : weight;
      const value = metric.potential[peak] / steady[peak];
      assert.ok(clearing ? value <= previous + 1e-12 : value >= previous - 1e-12);
      previous = value;
      if (fraction > 0 && fraction < 1) partial = true;
      near(metric.mass, mass * fraction);
      for (let i = 0; i < steady.length; i++) near(metric.potential[i], fraction * steady[i]);
      checkMetric(metric, probe, fraction * scalar);
      metric.sample(...probe, measured.fill(NaN));
      for (let i = 0; i < 3; i++) near(measured[i], fraction * acceleration[i]);
    }
    assert.ok(partial, 'the field must pass through a partial response');
    near(previous, clearing ? 0 : 1);
  }
  checkMetric(metric, probe, 0);
});

test('two spacing distributions on the same source give distinct delays without changing the Poisson field', () => {
  const { field, metric, load } = fixture();
  const narrow = gapSpectrum(Float64Array.from(heights, (_, i) => 200 + 1.6 * i));
  const other = createSpacetime(field, narrow);
  load();
  const original = field.potential.slice();
  for (const dt of [0, referenceTime / 8, 3 * referenceTime / 8]) {
    metric.advance(dt);
    other.advance(dt);
  }
  assert.ok(metric.mass > 0 && metric.mass < field.mass);
  assert.equal(other.mass, 0);
  assert.ok(other.potential.every(v => v === 0));
  for (const dt of [-0.01, NaN, Infinity]) assert.throws(() => metric.advance(dt), RangeError);
  assert.deepEqual(field.potential, original);
});

test('reset during a transient discards pending response from the preceding growth cycle', () => {
  const { field, metric, load } = fixture();
  load();
  metric.advance(referenceTime);
  assert.ok(metric.potential.some(v => v !== 0));
  field.begin();
  field.solve();
  metric.reset();
  for (let k = 0; k < 32; k++) {
    metric.advance(referenceTime / 4);
    assert.ok(metric.potential.every(v => v === 0));
    checkMetric(metric, probe, 0);
  }
});

test('a short mass pulse at 30 and 60 Hz agrees with the difference of two step responses', () => {
  const coarse = fixture(), fine = fixture();
  coarse.load();
  fine.load();
  const steady = coarse.field.potential.slice(), dt = 1 / 30;
  const duration = 2 * dt;
  const strength = t => t <= 0 ? 0 : gapCDF(spectrum, t / referenceTime);
  for (let n = 1; n <= 24; n++) {
    if (n === 3) {
      for (const { field } of [coarse, fine]) {
        field.begin();
        field.solve();
      }
    }
    coarse.metric.advance(dt);
    fine.metric.advance(dt / 2);
    fine.metric.advance(dt / 2);
    const fraction = strength(n * dt) - strength(n * dt - duration);
    for (let i = 0; i < steady.length; i++) {
      near(coarse.metric.potential[i], fraction * steady[i]);
      near(fine.metric.potential[i], coarse.metric.potential[i]);
    }
    near(coarse.metric.rate(...probe), fine.metric.rate(...probe));
  }
});

test('a quadratic potential recovers all six tidal planes and the curvature symmetries in (ct,x,y,z)', () => {
  const field = createGravity(9);
  const { cells, spacing } = field;
  // Each entry of the Hessian has a different magnitude. A nonlinear time
  // dependence and mixed terms exercise both orders of time derivative.
  const H = [
    [3, -7, 13, -23],
    [-7, -5, 17, 29],
    [13, 17, 11, -31],
    [-23, 29, -31, 19],
  ].map(row => row.map(v => v * 1e-6));
  function setPotential(time) {
    for (let index = 0; index < field.potential.length; index++) {
      const p = [lightSpeed * time];
      for (let k = 0; k < 3; k++)
        p.push((Math.floor(index / cells ** k) % cells - (cells - 1) / 2) * spacing);
      let psi = 0;
      for (let a = 0; a < 4; a++)
        for (let b = 0; b < 4; b++) psi += 0.5 * p[a] * H[a][b] * p[b];
      field.potential[index] = psi * lightSpeed ** 2;
    }
  }
  // Each interval exceeds the support of the delay distribution, making
  // each stored snapshot exactly the prescribed quadratic at that time.
  const dt = (spectrum.max + 1) * referenceTime;
  setPotential(-2.5 * dt);
  const metric = createSpacetime(field, spectrum);
  setPotential(-dt);
  metric.advance(1.5 * dt);
  setPotential(0);
  metric.advance(dt);
  const R = (a, b, c, d) => metric.curvature(0, 0, 0, a, b, c, d);
  const axes = [0, 1, 2, 3];
  for (const a of axes) for (const b of axes) {
    if (a !== b) near(R(a, b, a, b), H[a][a] + H[b][b]);
    for (const c of axes) {
      if (a !== b && a !== c && b !== c) near(R(a, b, a, c), H[b][c]);
      for (const d of axes) {
        const value = R(a, b, c, d);
        if (new Set([a, b, c, d]).size === 4) near(value, 0);
        near(value, -R(b, a, c, d));
        near(value, -R(a, b, d, c));
        near(value, R(c, d, a, b));
        near(value + R(a, c, d, b) + R(a, d, b, c), 0);
      }
    }
  }
});

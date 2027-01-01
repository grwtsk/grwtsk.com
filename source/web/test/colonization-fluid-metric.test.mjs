import assert from 'node:assert/strict';
import test from 'node:test';
import { lightSpeed, referenceViscosity } from '../src/colonization/dynamics.js';
import { createFluid } from '../src/colonization/fluid.js';
import { width } from '../src/colonization/poisson.js';

const dt = 1 / 60, still = [0, 0, 0], manual = [0.3, 1.2, -0.45];
const probe = [0.43, 0.18, -0.22];
function metric(cells, psi) {
  const h = width / cells;
  const potential = Float64Array.from({ length: cells ** 3 }, (_, i) => {
    const z = (Math.floor(i / (cells ** 2)) + 0.5) * h - width / 2;
    return lightSpeed ** 2 * psi(z);
  });
  return { potential };
}

test('flat transport is unchanged and a constant local rate preserves the free helix', () => {
  const cells = 8, spin = 0.3, axialSpeed = 0.42;
  const [plain, flat, slow] = Array.from({ length: 3 }, () => createFluid({ cells, spin, axialSpeed }));
  const zero = metric(cells, () => 0), uniform = metric(cells, () => -0.01);
  for (const invalid of [-0.5, 0.5, NaN])
    assert.throws(() => slow.step(dt, still, true, metric(cells, () => invalid)), RangeError);
  slow.step(dt, still, true, uniform);
  assert.deepEqual(slow.sample(probe, []), plain.sample(probe, []));
  for (const fluid of [plain, flat, slow]) fluid.step(0.2, manual);
  plain.step(dt, still);
  flat.step(dt, still, true, zero);
  slow.step(dt, still, true, uniform);
  const baseline = plain.sample(probe, []);
  assert.deepEqual(flat.sample(probe, []), baseline);
  assert.deepEqual(flat.diagnostics(), plain.diagnostics());
  assert.ok(Math.hypot(...slow.sample(probe, []).map((x, k) => x - baseline[k])) > 1e-6);
  assert.ok(slow.diagnostics().after < 1e-12);
});

test('a uniform rate scales backtraced distance exactly once', () => {
  const cells = 8, h = width / cells, axialSpeed = 0.42, psi = -0.01;
  const fluid = createFluid({ cells, axialSpeed });
  const batch = fluid.exchange(cells ** 3);
  // Deposit the divergence-free shear v=(z²,0,0) at x faces.
  for (let i = 0; i < cells ** 3; i++) {
    const x = (i % cells) * h - width / 2;
    const y = (Math.floor(i / cells) % cells + 0.5) * h - width / 2;
    const z = (Math.floor(i / cells ** 2) + 0.5) * h - width / 2;
    batch.place(i, [x, y, z], 0);
    batch.react(i, [-z * z * h ** 3, 0, 0]);
  }
  batch.commit(dt);
  fluid.step(dt, still, true, metric(cells, () => psi));
  // A shifted quadratic has slope -2 shift at z=0. Trilinear
  // interpolation and constant diffusion cancel in the difference.
  const ux = z => fluid.sample([0, h / 2, z], [])[0];
  const uz = x => fluid.sample([x, h / 2, 0], [])[2];
  const curl = (ux(h / 2) - ux(-h / 2) - uz(h / 2) + uz(-h / 2)) / h;
  const rate = Math.sqrt((1 + 2 * psi) / (1 - 2 * psi));
  assert.ok(Math.abs(curl + 2 * axialSpeed * dt * rate * (1 - 8 * dt)) < 1e-13);
});

test('a vertical metric gradient tips a steady vortex by the predicted transverse acceleration', () => {
  // For W = (-Ωy, Ωx, 0) and ψ(z), only the vertical impulse is
  // nonzero to first order. Pressure corrections to curl and the
  // connection terms in diffusion enter at higher orders in ψ.
  const cells = 16, h = width / cells, spin = 0.37, x = 2 * h, y = h / 2;
  const shape = z => Math.sin(2 * Math.PI * z / width);
  function curl(scale) {
    const fluid = createFluid({ cells, spin, axialSpeed: 0 });
    fluid.step(dt, still, true, metric(cells, z => scale * shape(z)));
    const ux = z => fluid.sample([x, y, z], [])[0];
    const uz = u => fluid.sample([u, y, 0], [])[2];
    assert.ok(fluid.diagnostics().after < 1e-12);
    return (ux(h / 2) - ux(-h / 2) - uz(x + h / 2) + uz(x - h / 2)) / h;
  }
  assert.ok(curl(0.01) > 1e-5 && curl(-0.01) < -1e-5);
  // The transverse Laplacian of x²+y² cancels in the derivative.
  const slope = z => (shape(z + h / 2) - shape(z - h / 2)) / h;
  const alpha = referenceViscosity * dt / (h * h);
  const vertical = (1 - 2 * alpha) * slope(0) + alpha * (slope(h) + slope(-h));
  const expected = dt * (1 - 8 * dt) * 2 * spin ** 2 * x * vertical;
  const derivative = s => (curl(s) - curl(-s)) / (2 * s);
  assert.ok(Math.abs((4 * derivative(0.0005) - derivative(0.001)) / 3 - expected) < 1e-11);
});

test('a curved field alone cannot stir resting fluid or a held vortex', () => {
  const cells = 8, curved = metric(cells, z => 0.01 * Math.cos(2 * Math.PI * z / width));
  for (const running of [true, false]) {
    const fluid = createFluid({ cells, spin: running ? undefined : 0.5 });
    assert.equal(fluid.step(dt, still, running, curved), false);
    assert.deepEqual(fluid.sample(probe, []), still);
    assert.equal(fluid.diagnostics().energy, 0);
    assert.throws(() => fluid.step(dt, still, true, metric(4, () => 0)), RangeError);
  }
});

// Assemble the metric and face coordinates independently of the solver.
function slice(cells) {
  const h = width / cells, size = cells ** 3;
  const center = i => [0, 1, 2].map(k => (Math.floor(i / cells ** k) % cells + 0.5) * h - width / 2);
  const wrap = (i, k, step) => {
    const stride = cells ** k, j = Math.floor(i / stride) % cells;
    return i + ((j + step + cells) % cells - j) * stride;
  };
  const psi = Float64Array.from({ length: size }, (_, i) =>
    center(i).reduce((sum, x, a) => sum + 0.005 * Math.sin((a + 1) * 2 * Math.PI * x / width), 0));
  function face(i, k) {
    const low = wrap(i, k, -1), theta = psi[i] + psi[low];
    const alpha = Math.sqrt(1 + theta), beta = Math.sqrt(1 - theta);
    const p = center(i);
    p[k] -= h / 2;
    return { p, low, rate: alpha / beta, flux: alpha * beta ** 2, mass: (h * beta) ** 3 };
  }
  return { h, size, face, wrap, field: { potential: psi.map(q => q * lightSpeed ** 2) } };
}

test('pressure removes exactly a metric gradient from a prescribed solenoidal flux', () => {
  const cells = 8, { h, size, face, field } = slice(cells);
  // Even a gravity filter that rejects every mode must leave the
  // inverse Laplacian for pressure intact.
  const fluid = createFluid({ cells, gravityStrength: 1, gravityFilter: () => 0 });
  const batch = fluid.exchange(3 * size);
  fluid.step(dt, still, true, field);
  // Give each staggered face a known velocity via an impulse equal to
  // its proper mass times W. D(H W) vanishes for the first term alone.
  const pressure = Float64Array.from({ length: size }, (_, i) => 0.01 * Math.cos(2 * Math.PI * i / size));
  const flux = [0.3, -0.5, 0.1];
  for (let i = 0; i < size; i++) for (let k = 0; k < 3; k++) {
    const f = face(i, k), slot = 3 * i + k, impulse = [0, 0, 0];
    const w = flux[k] / f.flux + f.rate * (pressure[i] - pressure[f.low]) / h;
    impulse[k] = -f.mass * w;
    batch.place(slot, f.p, 0);
    batch.react(slot, impulse);
  }
  field.potential.fill(0); // Exchange must retain its own frozen snapshot.
  batch.commit(dt);
  const { before, after, rmsProjectionPressure } = fluid.diagnostics();
  assert.ok(before > 0.01 && after < 1e-12);
  assert.ok(Math.abs(rmsProjectionPressure - 0.01 / Math.SQRT2 / dt) < 1e-12);
  for (let i = 0; i < size; i++) for (let k = 0; k < 3; k++) {
    const f = face(i, k);
    assert.ok(Math.abs(f.flux * fluid.sample(f.p, [])[k] - flux[k]) < 1e-12);
  }
});

test('total flux through every curved cell balances with a helix, stirring and drag reactions', () => {
  const cells = 8, { h, size, face, field, wrap } = slice(cells);
  const fluid = createFluid({ cells, spin: 0.4, axialSpeed: 0.6 });
  function check() {
    const flow = (i, k) => {
      const f = face(i, k);
      return f.flux * fluid.sample(f.p, [])[k];
    };
    for (let i = 0; i < size; i++) {
      let divergence = 0;
      for (let k = 0; k < 3; k++) divergence += flow(wrap(i, k, 1), k) - flow(i, k);
      assert.ok(Math.abs(divergence / h) < 1e-12);
    }
  }
  fluid.step(dt, manual, true, field);
  check();
  const batch = fluid.exchange(1), f = face(1, 2);
  batch.place(0, f.p, 3);
  assert.ok(Math.abs(batch.limit - f.mass / 3) < 1e-14);
  batch.react(0, [0.001, -0.003, 0.002]);
  batch.commit(dt);
  check();
});

test('curved flow remains projected through reversals and agrees at 30 and 60 Hz', () => {
  const cells = 8, first = createFluid({ cells, spin: 0.2 }), second = createFluid({ cells, spin: 0.2 });
  for (let j = 0; j < 60; j++) {
    const field = metric(cells, z => 0.01 * Math.sin(j / 8 + 2 * Math.PI * z / width));
    const omega = j < 10 ? manual : j < 20 ? manual.map(a => -a) : still;
    first.step(2 * dt, omega, true, field);
    second.step(dt, omega, true, field);
    second.step(dt, omega, true, field);
    const { energy, after } = first.diagnostics();
    assert.ok(energy > 0 && energy < 2 && after < 1e-12);
    assert.deepEqual(first.sample(probe, []), second.sample(probe, []));
  }
});

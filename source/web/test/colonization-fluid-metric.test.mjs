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
  // nonzero. Its x derivative survives the MAC pressure projection.
  const cells = 16, h = width / cells, spin = 0.37, x = 2 * h, y = h / 2;
  for (const scale of [-0.01, 0.01]) {
    const psi = z => scale * Math.sin(2 * Math.PI * z / width);
    const fluid = createFluid({ cells, spin, axialSpeed: 0 });
    fluid.step(dt, still, true, metric(cells, psi));
    const ux = z => fluid.sample([x, y, z], [])[0];
    const uz = u => fluid.sample([u, y, 0], [])[2];
    const curl = (ux(h / 2) - ux(-h / 2) - uz(x + h / 2) + uz(x - h / 2)) / h;
    // The transverse Laplacian of x²+y² is constant near this edge,
    // so it cancels in the derivative. Account for vertical diffusion
    // and the full local driving coefficient before taking the curl.
    const slope = z => {
      const hi = psi(z + h / 2), lo = psi(z - h / 2);
      const rate = Math.sqrt((1 + hi + lo) / (1 - hi - lo));
      return (hi - lo) / h * rate / (1 - hi - lo);
    };
    const alpha = referenceViscosity * dt / (h * h);
    const vertical = (1 - 2 * alpha) * slope(0) + alpha * (slope(h) + slope(-h));
    const expected = dt * (1 - 8 * dt) * 2 * spin ** 2 * x * vertical;
    assert.ok(Math.abs(curl - expected) < 1e-13 && Math.abs(curl) > 1e-5);
    assert.ok(fluid.diagnostics().after < 1e-12);
  }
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

import assert from 'node:assert/strict';
import test from 'node:test';
import { sphereDirections } from '../src/colonization/circle.js';
import { createFluid } from '../src/colonization/fluid.js';
import { createSphereFlow } from '../src/colonization/sphere-flow.js';

const mark = (x, y, count = 1) => ({ x, y, sumX: x, sumY: y, count });
const marks = [mark(1, 0, 3), mark(0, 1), mark(-1, 0, 4), mark(0, -1, 2)];
const near = (a, b, tolerance = 1e-13) => assert.ok(Math.abs(a - b) < tolerance, `${a} differs from ${b}`);

test('roots start in spectral order and a pure axial current leaves them fixed', () => {
  const sphere = createSphereFlow(marks), r = 0.35;
  const roots = sphere.at(r);
  assert.ok(roots instanceof Float64Array);
  sphereDirections(marks).flat().forEach((x, i) => near(roots[i], r * x));
  const before = roots.slice();
  sphere.advance(0);
  const fluid = createFluid({ axialSpeed: -2 });
  for (let i = 0; i < 120; i++) sphere.advance(1 / 60, fluid);
  assert.deepEqual(roots, before);
  assert.throws(() => sphere.at(0), RangeError);
  assert.throws(() => sphere.advance(-1, fluid), RangeError);
  assert.throws(() => sphere.advance(1, fluid, () => NaN), RangeError);
});

test('a helical current gives its signed rigid rotation at either axial speed and grid spacing', () => {
  // All stencil samples stay inside the untapered region even at four cells.
  const r = 0.35, dt = 1 / 60;
  for (const [cells, spin, axialSpeed] of [[4, 0.37, -5], [16, -0.37, 2]]) {
    const fluid = createFluid({ cells, spin, axialSpeed });
    const sphere = createSphereFlow(marks), roots = sphere.at(r);
    const start = roots.slice();
    for (let i = 0; i < 120; i++) sphere.advance(dt, fluid);
    const a = 2 * spin;
    for (let i = 0; i < roots.length; i += 3) {
      near(roots[i], Math.cos(a) * start[i] - Math.sin(a) * start[i + 1]);
      near(roots[i + 1], Math.sin(a) * start[i] + Math.cos(a) * start[i + 1]);
      near(roots[i + 2], start[i + 2]);
    }
    const turned = roots.slice();
    assert.equal(sphere.at(2 * r), roots);
    turned.forEach((x, i) => near(roots[i], 2 * x));
    fluid.step(dt, [0, 0, 0], false);
    const held = roots.slice();
    sphere.advance(dt, fluid);
    assert.deepEqual(roots, held);
  }
});

test('a tilted local spin moves roots out of the equator without changing their radius', () => {
  // Rigid rotation about (1,1,0) takes the x axis onto the y axis in half a turn.
  const fluid = {
    spacing: 0.125,
    sample([x, y, z], out) {
      out[0] = z;
      out[1] = -z;
      out[2] = y - x;
    },
  };
  const sphere = createSphereFlow([mark(1, 0)]), roots = sphere.at(0.7);
  const dt = Math.PI / (256 * Math.SQRT2);
  for (let i = 1; i <= 256; i++) {
    sphere.advance(dt, fluid);
    near(Math.hypot(...roots), 0.7, 1e-15);
    if (i === 128) near(roots[2], -0.7 / Math.SQRT2);
  }
  near(roots[0], 0);
  near(roots[1], 0.7);
  near(roots[2], 0);
});

test('a tiny rigid spin survives arbitrary subdivisions of the same elapsed time', () => {
  const r = 0.5, spin = 2 ** -40;
  const fluid = createFluid({ cells: 8, spin, axialSpeed: 0 });
  const elapsed = 0.777;
  for (const steps of [[elapsed], [0, 0.21, 0.005, 0.062, 0.5], Array(37).fill(elapsed / 37)]) {
    const sphere = createSphereFlow([mark(1, 0), mark(-1, 0)]), roots = sphere.at(r);
    for (const dt of steps) sphere.advance(dt, fluid);
    near(roots[1] / (spin * r), elapsed);
    near(roots[4] / (spin * r), -elapsed);
  }
});

// On the unit sphere u = (0,x²,0) gives n·curl u = 2xz. The degree-two
// harmonic xz has eigenvalue 6 for −∆_S, so the stream function is xz/3.
const shear = {
  spacing: 0.5,
  sample([x], out) {
    out[0] = out[2] = 0;
    out[1] = x * x;
  },
};

test('the projected shear on the equator converges at second order', () => {
  // On z = 0 the angular speed is x/3. Starting at (±1,0,0) gives
  // x = ±sech(t/3), y = tanh(t/3).
  function error(steps) {
    const sphere = createSphereFlow([mark(1, 0), mark(-1, 0)]), roots = sphere.at(1);
    for (let i = 0; i < steps; i++) sphere.advance(3 / steps, shear);
    near(roots[0], -roots[3]);
    near(roots[1], roots[4]);
    near(roots[2], 0);
    return Math.hypot(roots[0] - 1 / Math.cosh(1), roots[1] - Math.tanh(1));
  }
  const coarse = error(16), fine = error(32);
  assert.ok(fine < 6e-6 && coarse / fine > 3.9 && coarse / fine < 4.1);
});

test('the clock and projected shear are evaluated at the physical start and midpoint', () => {
  const sphere = createSphereFlow([mark(1, 0)]), r = 0.6, dt = 0.5;
  const roots = sphere.at(r);
  const rate = (x, y, z) => 1 + x + y + z;
  const half = dt / 2 * (r / 3) * rate(r, 0, 0);
  const x = r * Math.cos(half), y = r * Math.sin(half);
  const angle = dt * (x / 3) * rate(x, y, 0);
  sphere.advance(dt, shear, rate);
  near(roots[0], r * Math.cos(angle));
  near(roots[1], r * Math.sin(angle));
  near(roots[2], 0);
});

test('surface shear stretches patches while preserving their area at unit clock rate', () => {
  // Longitude and z are equal-area coordinates. Estimate each transported
  // area element from two centered differences at an off-equator point.
  const epsilon = 1e-4;
  function direction(phi, z) {
    const r = Math.sqrt(1 - z * z);
    return [r * Math.cos(phi), r * Math.sin(phi), z];
  }
  for (const [phi, z] of [[0.8, 0.3], [-1.2, -0.6], [2.1, 0.8]]) {
    const sphere = createSphereFlow(marks), roots = sphere.at(1);
    roots.set([...direction(phi + epsilon, z), ...direction(phi - epsilon, z),
      ...direction(phi, z + epsilon), ...direction(phi, z - epsilon)]);
    const derivative = j => [0, 1, 2].map(k => (roots[j + k] - roots[j + k + 3]) / (2 * epsilon));
    const initial = Math.hypot(...derivative(0));
    for (let i = 0; i < 32; i++) sphere.advance(0.25 / 32, shear);
    const [a, b, c] = derivative(0), [x, y, z1] = derivative(6);
    assert.ok(Math.abs(Math.hypot(a, b, c) - initial) > 1e-3);
    near(Math.hypot(b * z1 - c * y, c * x - a * z1, a * y - b * x), 1, 1e-6);
  }
});

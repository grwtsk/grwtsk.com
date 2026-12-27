import assert from 'node:assert/strict';
import test from 'node:test';
import { rotationFlow } from '../src/colonization/flow.js';
import { orbit } from '../src/colonization/camera.js';

const near = (actual, expected, tolerance = 1e-10) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} differs from ${expected}`);
function phase(flow, radius = 0.5) {
  const [x, , z] = flow.map([radius, 0, 0], []);
  return Math.atan2(-z, x);
}

test('viscous spin-up approaches the analytic lag for constant wall speed', () => {
  const viscosity = 0.035, speed = 0.12;
  const flow = rotationFlow({ viscosity, cells: 48 });
  assert.equal(flow.version, 0);
  assert.equal(flow.advance(0, [0, speed, 0]), false);
  assert.equal(flow.advance(1, [0, 0, 0]), false);
  flow.advance(0.1, [0, speed, 0]);
  assert.ok(phase(flow) > 0 && phase(flow, 0.25) > phase(flow, 0.95));
  flow.advance(60, [0, speed, 0]);
  for (let i = 1; i <= 48; i++) {
    const r = i / 48;
    near(phase(flow, r), speed * (1 - r * r) / (8 * viscosity));
  }
  const initial = phase(flow);
  flow.advance(0.5, [0, 0, 0]);
  assert.ok(phase(flow) < initial && phase(flow) > 0);
  flow.advance(60, [0, 0, 0]);
  near(phase(flow), 0);
  assert.equal(flow.advance(1, [0, 0, 0]), false);
});

test('lag follows signed rotation, viscosity and elapsed time across frame rates', () => {
  function run(speed, hz, viscosity = 0.035) {
    const flow = rotationFlow({ viscosity });
    for (let i = 0; i < 2 * hz; i++) flow.advance(1 / hz, [0, speed, 0]);
    return phase(flow);
  }
  const base = run(0.1, 30);
  assert.ok(base > 0);
  near(run(0.1, 120), base);
  near(run(-0.2, 60), -2 * base);
  assert.ok(run(0.1, 60, 0.14) < base);
});

test('composed swirls fix the common zero, preserve radii and conserve local volume', () => {
  const flow = rotationFlow();
  flow.advance(0.7, [0.9, -1.2, 0.35]);
  assert.equal(Math.hypot(...flow.map([0, 0, 0], [])), 0);
  const p = [0.41, -0.21, 0.54];
  for (const q of [p, [1, 0, 0], [0, -1, 0], [-0.25, 0.4, 0.32]]) {
    const mapped = flow.map(q, []);
    near(Math.hypot(...mapped), Math.hypot(...q));
    // Cardinal surface points are on each rotation axis or at its rim.
    if (Math.hypot(...q) === 1) near(Math.hypot(...mapped.map((x, i) => x - q[i])), 0);
    else assert.notDeepEqual(mapped, q);
  }
  const eps = 1e-6;
  const [a, b, c] = p.map((_, i) => {
    const offset = d => flow.map(p.map((x, j) => i === j ? x + d : x), []);
    const hi = offset(eps), lo = offset(-eps);
    return hi.map((x, j) => (x - lo[j]) / (2 * eps));
  });
  near(a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2])
    + a[2] * (b[0] * c[1] - b[1] * c[0]), 1, 1e-8);
  assert.throws(() => rotationFlow({ viscosity: 0 }), RangeError);
  assert.throws(() => flow.advance(-1, [0, 0, 0]), RangeError);
  assert.throws(() => flow.advance(1, [NaN, 0, 0]), RangeError);
});

test('real orbit velocity includes automatic motion, drag, elevation and coast', () => {
  const canvas = Object.assign(new EventTarget(), {
    clientWidth: 800, clientHeight: 600, setPointerCapture() {},
  });
  const controller = new AbortController();
  const draw = orbit(canvas, controller.signal, () => {}, 24);
  const tick = delta => draw({ delta, width: 800, height: 600, reduced: false });
  const event = (name, props) => canvas.dispatchEvent(Object.assign(new Event(name), props));
  tick(0);
  near(tick(0.1).angularVelocity[1], 0.045);
  event('pointerdown', { isPrimary: true, button: 0, pointerId: 1, clientX: 400, clientY: 300 });
  event('pointermove', { pointerId: 1, clientX: 325, clientY: 380 });
  const [x, y, z] = tick(0.1).angularVelocity;
  assert.ok(x < 0 && y > 0.045 && z > 0);
  event('pointerup', { pointerId: 1 });
  assert.ok(tick(0.05).angularVelocity[1] > 0.045);
  event('keydown', { key: ' ' });
  const still = tick(0.05);
  assert.ok(still.paused);
  near(Math.hypot(...still.angularVelocity), 0);
  controller.abort();
});

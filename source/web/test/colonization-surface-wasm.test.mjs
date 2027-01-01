import assert from 'node:assert/strict';
import test from 'node:test';
import { OrthographicCamera, PerspectiveCamera } from 'three';
import { fluidStep, lightSpeed } from '../src/colonization/dynamics.js';
import { createFluid } from '../src/colonization/fluid.js';
import { createGravity } from '../src/colonization/gravity.js';
import { createLens } from '../src/colonization/lensing.js';
import { metricSources } from '../src/colonization/metric-sources.js';
import { createSpacetime, metricView } from '../src/colonization/spacetime.js';
import { createSphereFlow } from '../src/colonization/sphere-flow.js';

function scalar(create) {
  const wasm = WebAssembly;
  try {
    globalThis.WebAssembly = undefined;
    return create();
  } finally {
    globalThis.WebAssembly = wasm;
  }
}

function model() {
  const field = createGravity(16);
  field.deposit(0.3, -0.7, 1.25, 0.01);
  field.deposit(-0.1, 0.1, 0, 0.4);
  field.solve();
  return createSpacetime(field);
}

test('Wasm vorticity and midpoint rotation match scalar surface trajectories across resizes', t => {
  const marks = Array.from({ length: 15 }, (_, i) => ({
    x: Math.cos(i), y: Math.sin(i), sumX: i, sumY: 1, count: 16,
  }));
  const metric = model();
  const fluid = createFluid();
  const projected = createSphereFlow(marks), reference = createSphereFlow(marks);
  assert.equal(fluid.faces.length, 3 * 4096);
  const probe = { spacing: fluid.spacing, sample: fluid.sample };
  const calls = t.mock.method(WebAssembly, 'Instance');
  for (const radius of [0.39, 0.425, 0.28, 0.042, 0.39]) {
    const roots = projected.at(radius), other = reference.at(radius), initial = roots.slice();
    for (const rate of [metric.rate, undefined, metric.rate]) {
      fluid.step(fluidStep, [0.25, -0.7, 0.9], true, metric);
      projected.advance(fluidStep, fluid, rate);
      reference.advance(fluidStep, probe, rate);
      assert.deepEqual(roots, other);
    }
    assert.notDeepEqual(roots, initial);
  }
  assert.ok(calls.mock.calls.some(call => call.result.exports.sphere));
});

test('Wasm responses preserve irregular delays, partial sources and resets after memory growth', t => {
  const n = 257;
  const curves = Array.from({ length: n }, (_, i) =>
    Float32Array.from({ length: 2 + i % 9 }, (_, j) => 1 - Math.exp(-j / (i % 4 + 1))));
  const field = { cells: 16, spacing: 2.5 / 16, density: new Float64Array(4096),
    solvePotential: (rho, mass, out) => out.set(rho) };
  const calls = t.mock.method(WebAssembly, 'Instance');
  const fast = metricSources(field, curves), slow = scalar(() => metricSources(field, curves));
  assert.ok(calls.mock.calls.some(call => call.result.exports.history));
  const actual = field.density.slice(), expected = field.density.slice();
  const indices = new Int32Array(8);
  const weights = Float64Array.of(0.1, 0.12, 0.234, 0.06, 0.11, 0.19, 0.12, 0.066);
  for (let frame = 0; frame < 75; frame++) {
    fast.begin();
    slow.begin();
    for (let b = 0; b < (frame * 37) % (n + 1); b++) {
      for (let k = 0; k < 8; k++) indices[k] = (frame + b * 37 + k * 11) % 4096;
      fast.store(indices, weights, (b + 1) / n);
      slow.store(indices, weights, (b + 1) / n);
    }
    const step = frame % 39 === 0 ? Infinity : fluidStep * [0.125, 0.8, 1, 2.3][frame % 4];
    assert.equal(fast.solve(step, actual), slow.solve(step, expected));
    assert.deepEqual(actual, expected);
  }
});

test('render snapshots reproduce lapse, acceleration and every lens texel in either camera', t => {
  const metric = model(), { cells, width, spacing, mass, strength, potential, acceleration } = metric;
  const view = metricView({ cells, width, spacing, mass, strength,
    potential: potential.slice(), acceleration: acceleration.map(axis => axis.slice()) });
  assert.equal(view.lapse(1, 2, 0), metric.lapse(1, 2, 0));
  assert.deepEqual(view.sample(-1, 2, 0, []), metric.sample(-1, 2, 0, []));
  const calls = t.mock.method(WebAssembly, 'Instance');
  const fast = createLens(view, lightSpeed), slow = scalar(() => createLens(metric, lightSpeed));
  assert.ok(calls.mock.calls.some(call => call.result.exports.lens));
  for (const camera of [new PerspectiveCamera(), new OrthographicCamera()]) {
    for (const point of [[1, 0.2, 5], [0, 0, 0], [-2, 0, 0]]) {
      camera.position.set(...point);
      camera.lookAt(0, 0, 0);
      assert.deepEqual(fast.update(camera), slow.update(camera));
    }
  }
  view.mass = 0;
  assert.ok(fast.update(new PerspectiveCamera()).every(value => value === 0));
});

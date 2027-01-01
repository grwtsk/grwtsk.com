import assert from 'node:assert/strict';
import test from 'node:test';
import { createFluid } from '../src/colonization/fluid.js';
import { lightSpeed } from '../src/colonization/dynamics.js';

const options = { viscosity: 0.008, gravityStrength: 1 };
const dt = 1 / 60;
const curved = { potential: Float64Array.from({ length: 4096 }, (_, i) =>
  0.42 * Math.cos(i / 55) * Math.sin(i / 100) - 0.11) };
const flat = { potential: new Float64Array(4096) };

test('the Wasm MAC grid preserves the scalar velocity, pressure, drag and flux across metric changes', () => {
  const fast = createFluid(options), wasm = WebAssembly;
  let scalar;
  try {
    globalThis.WebAssembly = undefined;
    scalar = createFluid(options);
  } finally {
    globalThis.WebAssembly = wasm;
  }
  const exchanges = [fast.exchange(3), scalar.exchange(3)];
  assert.equal(fast.faces.length, 3 * 4096);
  assert.equal(scalar.faces, undefined);
  const probes = [[0.2, -0.4, 0.71], [1.249, -1.25, 0], [-8, 6.4, 3.5]];
  function compare() {
    assert.deepEqual(fast.diagnostics(), scalar.diagnostics());
    for (const point of probes) assert.deepEqual(fast.sample(point, []), scalar.sample(point, []));
  }
  for (const metric of [curved, flat, curved, undefined, curved]) {
    // Freeze even on an idle grid. Each batch must retain the metric of
    // its last step until the complete reaction has been projected.
    assert.equal(fast.step(dt, undefined, true, metric), scalar.step(dt, undefined, true, metric));
    assert.equal(Boolean(exchanges[0].grid.volume), metric === curved);
    compare();
    for (const batch of exchanges) {
      probes.forEach((point, i) => {
        batch.place(i, point, (i + 1) * 0.004);
        batch.react(i, [0.0004 * i, -0.00072, 0.0001]);
      });
    }
    assert.equal(exchanges[0].limit, exchanges[1].limit);
    for (let i = 0; i < probes.length; i++)
      assert.deepEqual(exchanges[0].gather(i, []), exchanges[1].gather(i, []));
    for (const batch of exchanges) batch.commit(dt);
    compare();
    for (const f of [fast, scalar]) f.step(2 * dt, [0.5, -0.2, 0.1], true, metric);
    compare();
    if (!metric) {
      for (const f of [fast, scalar]) f.stop();
      compare();
    }
  }
});

test('batched drag writes the live faces once and invalid metrics still fail', () => {
  const fluid = createFluid(), { grid } = fluid.exchange(1);
  const delta = [0, 1, 2].map(() => new Float64Array(4096));
  delta[1].fill(0.125);
  grid.commit(dt, delta);
  assert.deepEqual(fluid.sample([0, 0, 0], []), [0, 0.125, 0]);
  assert.deepEqual(grid.velocity[1], delta[1]);
  assert.equal(grid.velocity[1].buffer, fluid.faces.buffer);
  assert.throws(() => fluid.step(dt, undefined, true, { potential: [] }), /Mismatched/);
  const invalid = { potential: new Float64Array(4096) };
  for (const bad of [NaN, Infinity, lightSpeed ** 2 / 2]) {
    invalid.potential[23] = bad;
    assert.throws(() => fluid.step(dt, undefined, true, invalid), /metric signature/);
  }
  assert.equal(createFluid({ spin: 1 }).faces, undefined);
  assert.equal(createFluid({ cells: 8 }).faces, undefined);
});

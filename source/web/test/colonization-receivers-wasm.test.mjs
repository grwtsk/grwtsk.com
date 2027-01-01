import assert from 'node:assert/strict';
import test from 'node:test';
import { receivers } from '../src/colonization/light-field.js';

test('Wasm light bins match JS through escapes, shared joints, growth and replay', t => {
  const wasm = WebAssembly, instances = t.mock.method(wasm, 'Instance');
  const fast = receivers();
  assert.equal(instances.mock.callCount(), 1);
  let reference;
  try {
    globalThis.WebAssembly = undefined;
    reference = receivers();
  } finally {
    globalThis.WebAssembly = wasm;
  }

  // Every pair of endpoints shares a position. In bud mode their self
  // exclusions still differ. Keep a few emitters far from the dense cloud.
  const n = 2051;
  const xyz = Float32Array.from({ length: 3 * n }, (_, j) => {
    const i = Math.floor(j / 6), axis = j % 3;
    return Math.sin(i * 0.3 + axis) * (i % 101 ? 0.04 : 20);
  });
  const position = { array: xyz, count: n };
  const lamps = Array.from({ length: 173 }, (_, i) => ({
    position: { x: xyz[6 * i], y: xyz[6 * i + 1], z: xyz[6 * i + 2] },
    distance: 0.002 + 0.001 * (i % 11),
    userData: { slot: 2 * i, wave: Float64Array.from({ length: 6 }, (_, j) => Math.sin(i + j)) },
  }));
  // This source covers multiple tiles. Each receiver must see it only once.
  lamps.at(-1).distance = 1;
  for (const [start, count, active] of [[1, 17, 12], [0, n, 172], [3, n - 7, 173], [1, 17, 12]]) {
    for (const buds of [false, true]) {
      const run = receive => {
        const radiance = { array: new Float32Array(xyz.length).fill(-1) };
        receive({ attributes: { position, radiance }, drawRange: { start, count } }, lamps, active, buds);
        return radiance.array;
      };
      assert.deepEqual(run(fast), run(reference));
    }
  }
});

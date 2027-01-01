import assert from 'node:assert/strict';
import test from 'node:test';
import { createContacts, softening } from '../src/colonization/accretion.js';
import { createMutualGravity } from '../src/colonization/mutual-gravity.js';

function compareBackends(t, create) {
  const wasm = WebAssembly;
  const instances = t.mock.method(wasm, 'Instance');
  const fast = create();
  assert.equal(instances.mock.callCount(), 1);
  try {
    globalThis.WebAssembly = undefined;
    return [fast, create()];
  } finally {
    globalThis.WebAssembly = wasm;
  }
}

test('the Wasm tree matches every JS acceleration through partial reveals and replay', t => {
  const n = 509;
  const [fast, reference] = compareBackends(t, () => createMutualGravity(n, 1, softening));
  const positions = Float64Array.from({ length: 3 * n }, (_, i) =>
    Math.sin(i * 7.43) * Math.cos(i / 11) + (i % 5 ? 0 : 2));
  const masses = Float64Array.from({ length: n }, (_, i) => 0.001 * (1 + i % 17));
  const actual = new Float64Array(3 * n).fill(-1), expected = actual.slice();
  for (const count of [3, 47, n, 1, 170, n]) {
    fast(positions, masses, count, actual);
    reference(positions, masses, count, expected);
    assert.deepEqual(actual, expected);
  }
  masses[n - 1] = 0;
  assert.throws(() => fast(positions, masses, n, actual), RangeError);
  masses[n - 1] = 1;
  positions[1] = NaN;
  assert.throws(() => fast(positions, masses, n, actual), RangeError);
});

test('Wasm contacts preserve the impulse order, including equal reaches and pair list growth', t => {
  const n = 61;
  const buds = Array.from({ length: n }, (_, i) => 2 * i + 1);
  const nodes = Array.from({ length: 2 * n }, (_, i) =>
    ({ position: [Math.sin(i) / 3, Math.cos(i) / 3, i / n] }));
  const [fast, reference] = compareBackends(t, () => createContacts(buds, nodes));
  const rest = Float64Array.from(buds.flatMap(i => nodes[i].position));
  const masses = Float64Array.from(buds, i => 1 + i % 5);
  const unit = new Float64Array(n).fill(1);
  const initial = new Float64Array(3 * nodes.length).fill(0.25);
  // Compress every tip inside a single diameter to exceed the initial 6*n
  // pair allocation. Subsequent solves must reuse the grown scratch space.
  for (const [count, scale] of [[32, 0.08], [n, 0.003], [13, 0.02], [n, 0.04]]) {
    const positions = rest.map(x => x * scale);
    const actual = initial.slice(), expected = initial.slice();
    fast(positions, masses, unit, unit, unit, actual, count, 1 / 60);
    reference(positions, masses, unit, unit, unit, expected, count, 1 / 60);
    assert.deepEqual(actual, expected);
    assert.notDeepEqual(actual, initial);
  }
});

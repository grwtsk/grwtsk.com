import assert from 'node:assert/strict';
import test from 'node:test';
import { gravityWindow } from '../src/colonization/gravity.js';
import { poisson, width } from '../src/colonization/poisson.js';

test('SIMD pressure and filtered gravity match every scalar grid value across solves', t => {
  const n = 16, h = width / n;
  const makeSolvers = () => [poisson(n, h), poisson(n, h, gravityWindow())];
  const instances = t.mock.method(WebAssembly, 'Instance');
  const fast = makeSolvers();
  assert.equal(instances.mock.callCount(), 2);

  const wasm = WebAssembly;
  let scalar;
  try {
    globalThis.WebAssembly = undefined;
    scalar = makeSolvers();
  } finally {
    globalThis.WebAssembly = wasm;
  }

  // Alternate the two distinct filters, then reuse both workspaces.
  for (const signal of [
    i => Math.cos(i / 13) - Math.sin(i / 311),
    i => Number(i === n ** 3 - 1),
    () => 0,
  ]) {
    for (let k = 0; k < fast.length; k++) {
      const actual = Float64Array.from({ length: n ** 3 }, (_, i) => signal(i));
      const expected = actual.slice();
      fast[k](actual);
      scalar[k](expected);
      assert.deepEqual(actual, expected);
    }
  }
  assert.equal(instances.mock.callCount(), 2);
});

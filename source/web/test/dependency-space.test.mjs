import assert from 'node:assert/strict';
import test from 'node:test';
import { dependencySpace } from '../src/domain/dependency-space.js';
import { readFileSync } from 'node:fs';
import { createAffine } from '../src/domain/affine.js';

const program = new WebAssembly.Module(readFileSync(new URL('../public/affine.wasm', import.meta.url)));
const { principalOpen, zeroLocus } = createAffine(program);

test('the zero locus and principal open partition the supplied window', () => {
  const points = [5, 2, 3, 7, 2];
  assert.deepEqual(zeroLocus(0, points), [5, 2, 3, 7]);
  assert.deepEqual(principalOpen(0, points), []);
  assert.deepEqual(zeroLocus(1, points), []);
  assert.deepEqual(principalOpen(-1, points), [5, 2, 3, 7]);
  assert.deepEqual(zeroLocus(-12, points), [2, 3]);
  assert.deepEqual(principalOpen(-12, points), [5, 7]);
  assert.deepEqual(zeroLocus(11, points), []);
  assert.deepEqual(points, [5, 2, 3, 7, 2]);
});

test('the generic point belongs to every nonempty principal open of Spec ℤ', () => {
  const points = [5, 0, 2, 3, 0, 7];
  assert.deepEqual(zeroLocus(0, points), [5, 0, 2, 3, 7]);
  assert.deepEqual(principalOpen(0, points), []);
  assert.deepEqual(zeroLocus(-12, points), [2, 3]);
  assert.deepEqual(principalOpen(-12, points), [5, 0, 7]);
  assert.deepEqual(principalOpen(210, points), [0]);
  assert.deepEqual(zeroLocus(1, [0]), []);
  assert.deepEqual(principalOpen(-1, []), []);
});

test('the Wasm boundary checks generators and genuine point labels independently', () => {
  for (const fn of [zeroLocus, principalOpen]) {
    for (const bad of [1.5, NaN, Infinity, 2 ** 53, '2', null]) {
      assert.throws(() => fn(bad, []), RangeError);
      assert.throws(() => fn(0, [2, bad, 0]), RangeError);
    }
    for (const bad of [-2, 1, 4, 9, 2047, 341_550_071_728_321]) {
      assert.throws(() => fn(1, [0, 2, bad]), RangeError);
    }
  }
  const p = 9_007_199_254_740_881;
  assert.deepEqual(zeroLocus(-p, [0, 2, p]), [p]);
});

test('principal opens intersect by multiplication and commute with restriction', () => {
  const window = [0, 2, 3, 5, 7];
  for (let a = -6; a <= 6; a++) {
    const open = principalOpen(a, window);
    const closed = zeroLocus(a, window);
    assert.deepEqual(closed, window.filter((p) => !open.includes(p)));
    for (let b = -6; b <= 6; b++) {
      const restricted = principalOpen(b, open);
      assert.deepEqual(restricted, principalOpen(a * b, window));
      assert.deepEqual(zeroLocus(b, open), open.filter((p) => !restricted.includes(p)));
    }
  }
});

test('a window can cross the Wasm staging boundary without splitting its set', () => {
  const sieve = new Uint8Array(40_001);
  const points = [];
  for (let p = 2; p < sieve.length; p++) {
    if (sieve[p]) continue;
    points.push(p);
    for (let n = p * p; n < sieve.length; n += p) sieve[n] = 1;
  }
  assert.ok(points.length > 4096);
  const last = points.at(-1);
  const input = [...points, 0, 2, last];
  assert.deepEqual(zeroLocus(2 * last, input), [2, last]);
  assert.deepEqual(principalOpen(2 * last, input), [...points.slice(1, -1), 0]);
  assert.throws(() => zeroLocus(0, [...input, 15]), RangeError);
});

test('zero loci respect products and prime powers', () => {
  const points = [2, 3, 5, 7, 11];
  assert.deepEqual(zeroLocus(12 * 35, points), [2, 3, 5, 7]);
  assert.deepEqual(zeroLocus(12 ** 3, points), zeroLocus(12, points));
  assert.deepEqual(principalOpen(12 * 35, points), [11]);
});

test('expansion follows prerequisites, adherence finds consumers, and cycles coalesce', () => {
  const edges = new Map([
    [0, [1]],
    [1, [0, 2]],
    [2, [3]],
    [3, []],
  ]);
  const space = dependencySpace(edges);
  edges.clear();
  assert.deepEqual(space.component(0), new Set([0, 1]));
  assert.deepEqual(space.expand([1, 1]), new Set([0, 1, 2, 3]));
  assert.deepEqual(space.adherence([1]), new Set([0, 1]));
  assert.deepEqual(space.ready([0, 2, 3]), new Set([2, 3]));
  assert.throws(() => space.expand([4]), RangeError);
  assert.throws(() => dependencySpace(new Map([[0, [1]]])), RangeError);
});

test('expansion and readiness are adjoint on every three-node relation', () => {
  const points = [0, 1, 2];
  const subsets = Array.from({ length: 8 }, (_, mask) => points.filter((i) => mask & (1 << i)));
  const subset = (a, b) => [...a].every((x) => b.has(x));
  for (let mask = 0; mask < 512; mask++) {
    const graph = new Map(points.map((i) => [i, subsets[(mask >> (3 * i)) & 7]]));
    const space = dependencySpace(graph);
    for (const keys of subsets) {
      const expanded = space.expand(keys);
      assert.deepEqual(space.expand(expanded), expanded);
      for (const available of subsets) {
        assert.equal(subset(expanded, new Set(available)), subset(keys, space.ready(available)));
      }
    }
  }
});

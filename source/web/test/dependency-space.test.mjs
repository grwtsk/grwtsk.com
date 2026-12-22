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
  assert.throws(() => zeroLocus(1.5, points), RangeError);
  assert.throws(() => zeroLocus(0, [0]), RangeError);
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

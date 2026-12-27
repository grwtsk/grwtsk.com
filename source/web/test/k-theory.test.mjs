import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createAffine } from '../src/domain/affine.js';
import { add, k0, pointClass, primesThrough, subtract, support } from '../src/k-theory/k0.js';
import { specZ, supportGenerator } from '../src/k-theory/spec-z.js';
import { prismaticCoordinates } from '../src/k-theory/prismatic.js';
import { createIncidence } from '../src/k-theory/incidence.js';
import { selectState } from '../src/k-theory/selection.js';
import { inspectState } from '../src/k-theory/inspect.js';
import { midiScore } from '../src/score.js';

const space = specZ([7, 2, 5, 3, 7]);
const wasm = new WebAssembly.Module(readFileSync(new URL('../public/affine.wasm', import.meta.url)));
const affine = createAffine(wasm, { userCount: 0 });

test('K₀ adds lengths, cancels signed terms and retains arbitrarily large coefficients', () => {
  const a = pointClass([7, 2, 7]);
  const b = k0([[3, -2], [7, -2], [5, 0], [2, '9007199254740992']]);
  assert.deepEqual(add(a, b), [[2, '9007199254740993'], [3, '-2']]);
  assert.deepEqual(subtract(add(b, a), a), b);
  assert.deepEqual(subtract(b, b), []);
  assert.equal(supportGenerator([[5, -1], [5, 1], [7, 3]]), 7n);
  assert.deepEqual(support([[5, -1], [5, 1]]), []);
  assert.deepEqual(JSON.parse(JSON.stringify(a)), a);
  assert.throws(() => { a[0][1] = '0'; }, TypeError);
  for (const label of [0, 1, -3, 4, 9, 3.5, '7', 2 ** 32]) assert.throws(() => pointClass([label]));
  for (const n of [NaN, 0.5, 1e20, '3.5', true, null]) assert.throws(() => k0([[2, n]]));
});

test('every subset has the expected closure and every closed support is a zero locus', () => {
  const { points, closedPoints, closure, zeroLocus, principalOpen } = space;
  assert.deepEqual(points, [0, 2, 3, 5, 7]);
  const subsets = Array.from({ length: 2 ** points.length }, (_, mask) =>
    points.filter((_, i) => mask & (1 << i)));
  for (const a of subsets) {
    assert.deepEqual(closure(a), a.includes(0) ? points : a);
    assert.deepEqual(closure(closure(a)), closure(a));
    if (!a.includes(0)) {
      const n = supportGenerator(pointClass(a));
      assert.deepEqual(zeroLocus(n), a);
      assert.deepEqual(principalOpen(n), points.filter(p => !a.includes(p)));
    }
  }
  assert.throws(() => closure([0, 11]));
  assert.deepEqual(zeroLocus(0), points);
  assert.deepEqual(principalOpen(0), []);
  assert.deepEqual(zeroLocus(210), closedPoints);
  assert.deepEqual(principalOpen(210), [0]);
  assert.deepEqual(specZ([]).closure([0]), [0]);
});

test('restriction composes and compatible sections glue uniquely, including zero coordinates', () => {
  const value = k0([[2, -3], [3, 5], [5, 1]]);
  const { restrict, glue } = space;
  const section = generator => ({ generator, value: restrict(value, generator) });
  assert.deepEqual(restrict(value, 0), []);
  assert.deepEqual(restrict(value, 1), value);
  for (let i = -9; i <= 9; i++) for (let j = -9; j <= 9; j++)
    assert.deepEqual(restrict(restrict(value, i), j), restrict(value, i * j));
  assert.deepEqual(glue([section(2), section(3)]), value);
  assert.deepEqual(glue([section(6), section(10), section(15)]), value);
  assert.throws(() => glue([section(6), section(2)]), /Incomplete/);
  assert.throws(() => glue([section(2), { generator: 3, value: [[2, -3]] }]), /Conflicting/);
  assert.throws(() => glue([section(2), { generator: 3, value: [[3, 2]] }]), /outside open/);
  assert.throws(() => restrict(pointClass([11]), 1), /outside window/);
  assert.throws(() => specZ([]).glue([]), /Incomplete/);
});

test('JS and the emitted Wasm agree on the generic point, signs, units and incidence', () => {
  const labels = specZ(primesThrough(1000));
  for (const n of [-124, -1, 0, 1, 2, 3, 30, 81, 780, 997, Number.MAX_SAFE_INTEGER]) {
    assert.deepEqual(affine.zeroLocus(n, labels.points), labels.zeroLocus(n));
    assert.deepEqual(affine.principalOpen(n, labels.points), labels.principalOpen(n));
  }
  const incidence = createIncidence(affine);
  const fiber = incidence.fiber(12, 49);
  assert.deepEqual(fiber.closed, [2, 3]);
  assert.deepEqual(fiber.open, [0, 5, 7]);
  assert.deepEqual(fiber.value, [[2, '1'], [3, '1']]);
  assert.deepEqual(incidence.edges(2, fiber.closedPoints), []);
  assert.equal(incidence.fiber(12, 50), fiber);
  incidence.windowAt(900);
  assert.equal(incidence.current(), fiber, 'looking ahead must not move the active state');
  assert.deepEqual(incidence.fiber(0, 9).value, pointClass([2, 3]));
});

test('local coordinates respect reduction and addition, with bounded Nygaard order', () => {
  const value = k0([[2, 8], [3, -9], [5, -1]]);
  const small = prismaticCoordinates(value, 2);
  assert.deepEqual(small.map(x => x.residue), ['0', '0', '24']);
  assert.deepEqual(small.map(x => x.nygaardOrder), [2, 2, 0]);
  const large = prismaticCoordinates(value, 12);
  assert.deepEqual(large.map(x => x.nygaardOrder), [3, 2, 0]);
  for (const [i, { p, residue }] of large.entries()) {
    assert.equal(BigInt(residue) % (BigInt(p) ** 2n), BigInt(small[i].residue));
    const [sum] = prismaticCoordinates(add(value.filter(([q]) => q === p), pointClass([p, p])), 12);
    assert.equal((BigInt(residue) + 2n) % (BigInt(p) ** 12n), BigInt(sum.residue));
  }
  for (const bad of [0, -1, 1.5, 65]) assert.throws(() => prismaticCoordinates(value, bad));
});

test('decimal state is immutable across projections, including shared keys and vanishing residues', () => {
  const frames = [['14.134725'], ['14.134725']];
  const state = selectState({ frames, count: 16, precision: 40 });
  const initial = structuredClone(state);
  frames[0][0] = '1';
  const song = midiScore(state, 80);
  assert.equal(song.chords[0].collisions, 1);
  song.chords[0].keys.reverse();
  song.chords[0].heights.pop();
  assert.deepEqual(state, initial);
  const inspection = inspectState(state, 1);
  assert.ok(BigInt(inspection.generator) > BigInt(Number.MAX_SAFE_INTEGER));
  assert.deepEqual(inspection.closed, support(state.total));
  assert.equal(inspection.open[0], 0);
  assert.ok(state.total.every(([, n]) => n === '2'));
  assert.equal('bpm' in state, false);
  const two = inspectState(selectState({ frames, count: 1, limit: 2 }), 1);
  assert.deepEqual(two.closed, [2]);
  assert.equal(two.local[0].residue, '0');
  assert.deepEqual(two.open, [0]);
});

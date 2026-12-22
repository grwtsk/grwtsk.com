import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createAffine } from '../src/domain/affine.js';
import { predict, finishAt, phase, playbackRange, span } from '../src/chamber/score/predictor.js';
import { unpackWindow, payloadBits } from '../src/chamber/score/ordinate-memory.js';
import { sweep } from '../src/chamber/score/sweep.js';

const bytes = (path) => readFileSync(new URL('../public/' + path, import.meta.url));
const affine = createAffine(new WebAssembly.Module(bytes('affine.wasm')));
affine.begin(6, 1_000_000);
for (let i = 0; i < 6; i++) affine.feed(i, bytes(`spectrum/freq-0${i}.bin`));
affine.finish();
const bank = affine.ordinates();

function complete(scan) {
  let step;
  do step = scan.next();
  while (!step.done);
  return step.value;
}

test('replay entire live windows and independently check all cells, including their overlap', () => {
  const anchors = [
    ...Array.from({ length: 999 }, (_, i) => i + 2),
    5000,
    10000,
    104729,
    407523,
    492113,
    finishAt,
  ];
  const blocks = new Map();
  for (const x of anchors) {
    const { base, first, last, end } = playbackRange(x);
    if (blocks.has(base)) continue;
    const result = complete(predict(bank, x));
    assert.deepEqual([result.base, result.first, result.last, result.end], [base, first, last, end]);
    const { z, high, bits, count } = unpackWindow(result.memory);
    assert.equal(result.payload, payloadBits(count, bits));
    assert.equal(result.memory.length, Math.ceil(result.payload / 8));
    const replay = complete(sweep(z, first, end - first + 1, high, bits));
    assert.deepEqual(replay, result.scores);
    const points = Array.from(replay, (v, i) => (v > 2 / 3 ? first + i : null)).filter(Boolean);
    assert.deepEqual(points, result.points);
    assert.ok(points.at(-1) > last);
    blocks.set(base, result);
  }
  assert.ok(new Set(Array.from(blocks.values(), (r) => r.count)).size > 1);
  // The predictor has finished all scans before the sieve exists.
  const sieve = new Uint8Array(830001).fill(1, 2);
  for (let p = 2; p * p < sieve.length; p++) {
    if (sieve[p]) for (let k = p * p; k < sieve.length; k += p) sieve[k] = 0;
  }
  for (const { first, end, scores } of blocks.values()) {
    for (let n = first; n <= end; n++)
      assert.equal(scores[n - first] > 2 / 3, Boolean(sieve[n]), 'classification at ' + n);
  }
  for (const x of anchors) {
    const { points, first, end } = blocks.get(playbackRange(x).base);
    const next = points.find((n) => n > x);
    assert.equal(next, sieve.indexOf(1, x + 1), 'next at ' + x);
    if (x > 2)
      assert.equal(
        points.findLast((n) => n < x),
        sieve.lastIndexOf(1, x - 1),
        'previous at ' + x,
      );
    assert.equal(points.includes(x), Boolean(sieve[x]), 'anchor at ' + x);
    assert.ok(first <= Math.max(2, x - span / 2) && end >= next + span / 2);
  }
});

test('log time sets the rotation across the held window', () => {
  const result = complete(predict(bank, 97));
  assert.deepEqual(
    result.points.filter((n) => n >= 89 && n <= 101),
    [89, 97, 101],
  );
  const g = unpackWindow(result.memory).z[0];
  assert.ok(Math.abs(Math.cos(phase(g, 101) - phase(g, 97)) - Math.cos(g * Math.log(101 / 97))) < 1e-12);
  assert.throws(() => complete(predict(bank, 0)), RangeError);
  assert.throws(() => complete(predict(bank, finishAt + 1)), RangeError);
  assert.throws(() => complete(predict(bank.subarray(1), 97)), RangeError);
});

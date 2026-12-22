import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createAffine } from '../src/domain/affine.js';
import { predict, finishAt, phase } from '../src/chamber/score/predictor.js';
import { ticksForGap } from '../src/domain/score-map.js';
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
  do step = scan.next(); while (!step.done);
  return step.value;
}

test('the selected window replays every classification without the source bank', () => {
  for (const x of [2, 97, 431, 1000, 104729, 407523, finishAt]) {
    const result = complete(predict(bank, x));
    const { z, high, bits, count } = unpackWindow(result.memory);
    assert.equal(result.payload, payloadBits(count, bits));
    assert.equal(result.memory.length, Math.ceil(result.payload / 8));
    const replay = complete(sweep(z, result.first, result.scores.length, high, bits));
    assert.deepEqual(replay, result.scores);
    const points = Array.from(replay, (v, i) => v > 2 / 3 ? result.first + i : null).filter(Boolean);
    assert.deepEqual(points, result.points);
    assert.ok(points.at(-1) > x);
    assert.ok(points[0] < x || x === 2);
  }
});

test('predict first, verify independently at every integer from 2 to 1000 and selected large gaps', () => {
  const anchors = [...Array.from({ length: 999 }, (_, i) => i + 2), 5000, 10000, 104729, 407523, 492113, finishAt];
  const results = anchors.map(x => complete(predict(bank, x)));
  const sieve = new Uint8Array(830001).fill(1, 2);
  for (let p = 2; p * p < sieve.length; p++) {
    if (sieve[p]) for (let k = p * p; k < sieve.length; k += p) sieve[k] = 0;
  }
  for (const [i, result] of results.entries()) {
    const x = anchors[i];
    assert.equal(result.points.at(-1), sieve.indexOf(1, x + 1), 'next at ' + x);
    if (x > 2) assert.equal(result.first, sieve.lastIndexOf(1, x - 1), 'previous at ' + x);
    assert.equal(result.points.includes(x), Boolean(sieve[x]), 'anchor at ' + x);
  }
  assert.ok(new Set(results.map(r => r.bits)).size > 1);
});

test('score time sets the horizon and log time sets the rotation', () => {
  const short = complete(predict(bank, 97, 1));
  const extended = complete(predict(bank, 97, 32));
  assert.deepEqual(short.points, [89, 97, 101]);
  assert.ok(extended.points.length > short.points.length);
  let elapsed = 0, last = 97;
  for (const x of extended.points.filter(n => n > 97)) {
    assert.ok(elapsed < 32);
    elapsed += ticksForGap(x - last);
    last = x;
  }
  assert.ok(elapsed >= 32);
  const g = unpackWindow(short.memory).z[0];
  assert.ok(Math.abs(Math.cos(phase(g, 101) - phase(g, 97)) - Math.cos(g * Math.log(101/97))) < 1e-12);
  assert.throws(() => complete(predict(bank, 0)), RangeError);
  assert.throws(() => complete(predict(bank.subarray(1), 97)), RangeError);
});

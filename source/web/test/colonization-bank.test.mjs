import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { selectBank } from '../src/colonization/bank.js';
import { decodePrefix } from '../src/domain/spectral-prefix.js';
import { selectState } from '../src/k-theory/selection.js';

const chunk = i => readFileSync(new URL(`../public/spectrum/freq-0${i}.bin`, import.meta.url));
const prefix = chunk(0).subarray(0, 3 * 128);
const row = (bank, rank) => Array.from(bank.picks.subarray(rank * bank.count, (rank + 1) * bank.count),
  index => bank.primes[index]);

test('the compact ordered rows, counts and score sums match independent decimal selection', () => {
  const options = { limit: 97, count: 5 };
  const heights = decodePrefix(prefix);
  const reference = selectState({ ...options, frames: heights.map(h => [h]) });
  const bank = selectBank([prefix], options);
  assert.ok(bank.heights instanceof Float64Array);
  assert.ok(bank.picks instanceof Uint8Array);
  assert.ok(bank.counts instanceof Uint32Array);
  assert.ok(bank.sums instanceof Float64Array);
  assert.ok(Array.isArray(bank.primes));
  assert.deepEqual(bank.primes, bank.primes.toSorted((a, b) => a - b));
  assert.deepEqual([...bank.heights], heights.map(Number));
  assert.equal(bank.picks.length, bank.heights.length * options.count);
  const sums = new Float64Array(bank.primes.length);
  for (const [i, { weights }] of reference.frames.entries()) {
    assert.deepEqual(row(bank, i), weights.map(w => w.p));
    for (const { p, weight } of weights) sums[bank.primes.indexOf(p)] += Number(weight);
  }
  assert.deepEqual(bank.primes.map((p, i) => [p, String(bank.counts[i])]).filter(([, n]) => n !== '0'),
    reference.total);
  for (const [i, total] of sums.entries()) assert.ok(Math.abs(bank.sums[i] - total) < 1e-10);
});

test('a single packed word can span three chunks, even with a reused stream buffer', () => {
  function* bytes() {
    const buffer = new Uint8Array(1);
    for (const byte of prefix) {
      buffer[0] = byte;
      yield buffer;
    }
  }
  const whole = selectBank([prefix]);
  assert.deepEqual(selectBank(bytes()), whole);
  assert.deepEqual(selectBank([prefix.subarray(0, 2), new Uint8Array(), prefix.subarray(2, 7),
    prefix.subarray(7)]), whole);
});

// Bridge long gaps with the largest legal u24 differences. Only the last
// row in each bridge represents the requested height.
function bridge(ticks) {
  const max = 0xffffff;
  const rows = Math.ceil(ticks / max);
  const data = Buffer.alloc(3 * rows, 255);
  data.writeUIntLE(ticks - (rows - 1) * max, data.length - 3, 3);
  return data;
}

test('the default 168-prime ranking matches Decimal at every real chunk endpoint', () => {
  const bridges = [], ranks = [], heights = [];
  let total = 0, rows = 0;
  for (let part = 0; part < 6; part++) {
    const bytes = chunk(part);
    let ticks = 0;
    for (let i = 0; i < bytes.length; i += 3) ticks += bytes.readUIntLE(i, 3);
    const packed = bridge(ticks);
    bridges.push(packed);
    rows += packed.length / 3;
    ranks.push(rows - 1);
    total += ticks;
    heights.push(total / 2 ** 19);
  }
  const bank = selectBank(bridges);
  assert.equal(bank.primes.length, 168);
  assert.equal(bank.count, 5);
  assert.equal(bank.counts.reduce((s, n) => s + n, 0), rows * 5);
  const reference = selectState({ frames: heights.map(h => [h.toFixed(19)]), limit: 1000, count: 5 });
  for (const [i, rank] of ranks.entries()) {
    assert.equal(bank.heights[rank], heights[i]);
    assert.deepEqual(row(bank, rank), reference.frames[i].weights.map(w => w.p));
  }
});

test('near ties are resolved at the cutoff and inside the retained list', () => {
  // At this exact dyadic height the distances of 11 and 13 can round
  // to the same double, while the decimal score of 13 is slightly higher.
  const ticks = 98_963_799_425;
  const packed = bridge(ticks);
  const reference = selectState({ frames: [[(ticks / 2 ** 19).toFixed(19)]], limit: 13, count: 6 });
  const expected = reference.frames[0].weights.map(w => w.p);
  assert.deepEqual(expected.slice(-2), [13, 11]);
  for (const count of [5, 6]) {
    const bank = selectBank([packed], { limit: 13, count });
    assert.deepEqual(row(bank, bank.heights.length - 1), expected.slice(0, count));
  }
});

test('invalid word boundaries, nonpositive differences and invalid selections fail', () => {
  for (const chunks of [[], [new Uint8Array()], [prefix.subarray(1)], [prefix.subarray(2)],
    [prefix, new Uint8Array(2), new Uint8Array(1)], [new Uint16Array(3)], [[1, 2, 3]]])
    assert.throws(() => selectBank(chunks));
  for (const options of [{ limit: 1 }, { limit: 1001 }, { limit: 2 }, { count: 0 },
    { count: 1.5 }, { count: 33 }, { count: Infinity }])
    assert.throws(() => selectBank([prefix], options), RangeError);
  const single = selectBank([prefix], { limit: 2, count: 1 });
  assert.deepEqual(single.primes, [2]);
  assert.ok(single.picks.every(index => index === 0));
  assert.equal(single.counts[0], single.heights.length);
});

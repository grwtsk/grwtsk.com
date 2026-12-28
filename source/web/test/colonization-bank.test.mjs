import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import Decimal from 'decimal.js';
import { arcRadius, selectBank } from '../src/colonization/bank.js';
import { phaseRate, resolveArc } from '../src/colonization/phase-bounds.js';
import { decodePrefix } from '../src/domain/spectral-prefix.js';

const chunk = i => readFileSync(new URL('../public/spectrum/freq-0' + i + '.bin', import.meta.url));
const prefix = chunk(0).subarray(0, 3 * 128);
const row = (bank, rank) => Array.from(bank.picks.subarray(bank.offsets[rank], bank.offsets[rank + 1]),
  index => bank.primes[index]);

// Independently walk outward in Decimal phase distance until the first
// closed arc containing both signs. Resolve every boundary as a set.
const D = Decimal.clone({ precision: 60 });
const turn = D.acos(-1).times(2);
function reference(primes) {
  const rates = primes.map(p => new D(p).ln().div(turn));
  return height => {
    const h = new D(height.toFixed(19));
    const points = rates.map((rate, i) => ({ p: primes[i], x: rate.times(h).mod(1).minus('0.5') }));
    const sorted = points.toSorted((a, b) => a.x.abs().cmp(b.x.abs()));
    let left = false, right = false, radius = new D('0.5');
    for (const { x } of sorted) {
      left ||= x.lte(0);
      right ||= x.gte(0);
      if (left && right) { radius = x.abs(); break; }
    }
    return points.filter(({ x }) => x.abs().lte(radius)).map(({ p }) => p);
  };
}

test('a closed arc accepts all ties and can cross an arbitrary rank', () => {
  assert.equal(arcRadius([-0.4, -0.3, -0.2, -0.1, 0.3, 0.3]), 0.3);
  assert.equal(arcRadius([0, -0.1, 0.1]), 0);
  assert.equal(arcRadius([0.2, 0.3]), 0.5);
  const bank = selectBank([prefix]);
  assert.deepEqual(row(bank, 0), [107, 631, 977, 983]);
  assert.deepEqual(row(bank, 1), [103, 617]);
  assert.ok(bank.histogram.slice(6).some(Boolean));
  assert.equal(bank.offsets.length, bank.heights.length + 1);
  assert.equal(bank.offsets.at(-1), bank.picks.length);
});

test('the compact rows and integer enclosures agree with independently ordered decimal phases', () => {
  const bank = selectBank([prefix], { limit: 97 });
  const expected = reference(bank.primes), bounds = bank.primes.map(phaseRate);
  assert.deepEqual([...bank.heights], decodePrefix(prefix).map(Number));
  const counts = new Uint32Array(bank.primes.length), sums = new Float64Array(bank.primes.length);
  for (const [i, h] of bank.heights.entries()) {
    const ps = expected(h);
    assert.deepEqual(row(bank, i), ps);
    const { mask } = resolveArc(h, bounds);
    assert.deepEqual(bank.primes.filter((_, j) => mask[j]), ps);
    for (const p of ps) {
      const j = bank.primes.indexOf(p);
      counts[j]++;
      sums[j] -= Math.cos(h * Math.log(p));
    }
  }
  assert.deepEqual(bank.counts, counts);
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

test('the 168-prime arc agrees with Decimal at all six endpoints and the widest row', () => {
  const ranks = [], bridges = [];
  let pending = 0, rows = 0;
  for (let part = 0; part < 6; part++) {
    const bytes = chunk(part);
    for (let i = 0; i < bytes.length; i += 3) {
      pending += bytes.readUIntLE(i, 3);
      if (i + 3 !== bytes.length && !(part === 4 && i === 686971 * 3)) continue;
      const n = Math.ceil(pending / 0xffffff), data = Buffer.alloc(3 * n, 255);
      data.writeUIntLE(pending - (n - 1) * 0xffffff, data.length - 3, 3);
      bridges.push(data);
      pending = 0;
      rows += n;
      ranks.push(rows - 1);
    }
  }
  const bank = selectBank(bridges), expected = reference(bank.primes);
  assert.equal(bank.primes.length, 168);
  assert.equal(row(bank, ranks[4]).length, 31);
  for (const rank of ranks) assert.deepEqual(row(bank, rank), expected(bank.heights[rank]));
});

test('invalid words and requests to force a selection width fail', () => {
  for (const chunks of [[], [new Uint8Array()], [prefix.subarray(1)], [prefix.subarray(2)],
    [prefix, new Uint8Array(2), new Uint8Array(1)], [new Uint16Array(3)], [[1, 2, 3]]])
    assert.throws(() => selectBank(chunks));
  for (const options of [{ limit: 1 }, { limit: 1001 }, { count: 5 }, { count: 0 }, { count: Infinity }])
    assert.throws(() => selectBank([prefix], options), RangeError);
  const single = selectBank([prefix], { limit: 2 });
  assert.equal(single.oneSided, single.heights.length);
  assert.equal(single.counts[0], single.heights.length);
});

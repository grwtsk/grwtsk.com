import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import Decimal from 'decimal.js';
import { prefixPhases } from './colonization-prefix-fixture.mjs';
import { primesThrough } from '../src/k-theory/k0.js';
import { arcRadius, selectBank, selectPhases } from '../src/colonization/bank.js';
import { phaseRate, resolveArc, riemannSiegelLimit } from '../src/colonization/phase-bounds.js';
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
  const bank = prefixPhases(prefix);
  assert.ok(bank.histogram.slice(6).some(Boolean));
  assert.equal(bank.offsets.length, bank.heights.length + 1);
  assert.equal(bank.offsets.at(-1), bank.picks.length);
});

test('the compact rows and integer enclosures agree with independently ordered decimal phases', () => {
  const bank = prefixPhases(prefix);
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

test('the derived prime range and arcs agree with Decimal at all six endpoints and the widest row', () => {
  const ranks = [], bridges = [];
  let pending = 0, rows = 0;
  for (let part = 0; part < 6; part++) {
    const bytes = chunk(part);
    for (let i = 0; i < bytes.length; i += 3) {
      pending += bytes.readUIntLE(i, 3);
      const firstTwo = part === 0 && i < 6;
      const widest = part === 3 && i === 714623 * 3;
      if (!firstTwo && !widest && i + 3 !== bytes.length) continue;
      const n = Math.ceil(pending / 0xffffff), data = Buffer.alloc(3 * n, 255);
      data.writeUIntLE(pending - (n - 1) * 0xffffff, data.length - 3, 3);
      bridges.push(data);
      pending = 0;
      rows += n;
      ranks.push(rows - 1);
    }
  }
  const bank = selectBank(bridges), expected = reference(bank.primes);
  assert.equal(bank.range.lastTerm, turn.pow(-1).times(bank.heights.at(-1)).sqrt().floor().toNumber());
  assert.equal(bank.primes.length, 126);
  assert.equal(bank.primes.at(-1), 701);
  assert.deepEqual(row(bank, ranks[0]), [107, 167, 401, 631]);
  assert.deepEqual(row(bank, ranks[1]), [103, 617]);
  assert.equal(row(bank, ranks[5]).length, 25);
  for (const rank of ranks) assert.deepEqual(row(bank, rank), expected(bank.heights[rank]));
});

test('invalid words and requests to force a selection width fail', () => {
  for (const chunks of [[], [new Uint8Array()], [prefix.subarray(1)], [prefix.subarray(2)],
    [prefix, new Uint8Array(2), new Uint8Array(1)], [new Uint16Array(3)], [[1, 2, 3]]])
    assert.throws(() => selectBank(chunks));
  for (const options of [{ limit: 1 }, { limit: 703 }, { limit: 1000 }, { count: 5 }, { count: 0 }, { count: Infinity }])
    assert.throws(() => selectBank([prefix], options), RangeError);
  const single = selectPhases(Float64Array.from(decodePrefix(prefix), Number), [2]);
  assert.equal(single.oneSided, single.heights.length);
  assert.equal(single.counts[0], single.heights.length);
});

test('the exact range changes at the first packed tick crossing each main-sum boundary', () => {
  for (const n of [1, 2, 3, 7, 701, 703, 704, 709, 1009, 1621, 50000]) {
    const first = turn.times(n).times(n).times(524288).ceil().toNumber();
    assert.equal(riemannSiegelLimit((first - 1) / 524288), n - 1);
    assert.equal(riemannSiegelLimit(first / 524288), n);
  }
  for (const invalid of [0, -1, 1 / 3, Infinity, NaN, 2 ** 34])
    assert.throws(() => riemannSiegelLimit(invalid), RangeError);
  assert.throws(() => selectBank([prefix.subarray(0, 9)]), /No prime/);
  const small = selectBank([prefix.subarray(0, 12)]);
  assert.deepEqual(small.primes, [2]);
  assert.equal(small.counts[0], 4);
});

test('the shared range grows with the packed bank beyond a thousand and byte-sized indices', () => {
  // Start with a tiny height. Its phases are one-sided, selecting the
  // entire union including the last column once the new endpoint arrives.
  const end = turn.times(1621 ** 2).times(524288).ceil().toNumber();
  const n = Math.ceil((end - 1) / 0xffffff);
  const packed = Buffer.alloc(3 * n, 255);
  packed.writeUIntLE(end - 1 - (n - 1) * 0xffffff, packed.length - 3, 3);
  const bank = selectBank([Uint8Array.of(1, 0, 0), packed]);
  assert.equal(bank.range.lastTerm, 1621);
  assert.equal(bank.range.lastPrime, 1621);
  assert.ok(bank.primes.length > 256);
  assert.deepEqual(row(bank, 0), [...primesThrough(1621)]);
  assert.deepEqual(row(bank, n), reference(bank.primes)(bank.heights[n]));
});

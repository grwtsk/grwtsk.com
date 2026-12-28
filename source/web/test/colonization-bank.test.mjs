import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import Decimal from 'decimal.js';
import { prefixPhases } from './colonization-prefix-fixture.mjs';
import { primesThrough } from '../src/k-theory/k0.js';
import { arcRadius, selectBank, selectPhases } from '../src/colonization/bank.js';
import { collisionRange } from '../src/colonization/collision-range.js';
import { phaseRate, resolveArc, constructiveSide } from '../src/colonization/phase-bounds.js';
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

test('Decimal phases verify the last obstruction, both widest arcs and the six chunk ends', () => {
  const primes = [...primesThrough(271)], expected = reference(primes);
  const heights = [];
  let ticks = 0, rank = 0;
  for (let part = 0; part < 6; part++) {
    const bytes = chunk(part);
    for (let i = 0; i < bytes.length; i += 3) {
      ticks += bytes.readUIntLE(i, 3);
      rank++;
      if (rank <= 2 || rank === 865694 || rank === 5398081 || rank === 5947508 ||
          i + 3 === bytes.length) heights.push(ticks / 524288);
    }
  }
  const bank = selectPhases(heights, primes);
  for (const [i, h] of heights.entries()) assert.deepEqual(row(bank, i), expected(h));
  assert.deepEqual(row(bank, 0), [107, 167, 257]);
  assert.deepEqual(row(bank, 1), [23, 103]);
  assert.deepEqual(row(bank, 2), [47, 53, 109, 157, 179, 271]);
  assert.equal(heights.filter((_, i) => row(bank, i).length === 23).length, 2);
  const h = heights[2];
  const sides = primes.map(p => {
    const x = new D(h.toFixed(19)).times(new D(p).ln()).div(turn).mod(1).minus('0.5');
    const side = x.abs().lt('0.25') ? (x.lt(0) ? -1 : 1) : 0;
    assert.equal(constructiveSide(h, phaseRate(p)), side);
    return side;
  });
  assert.ok(sides.includes(-1));
  assert.deepEqual(primes.filter((_, i) => sides[i] === 1), [271]);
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

// Exhaustively enumerate shared crossings without the production cache.
function firstCover(heights, end) {
  const primes = [...primesThrough(end)], n = primes.length;
  const sets = heights.map(h => {
    const phase = primes.map(p => new D(h).times(new D(p).ln()).div(turn).mod(1).minus('0.5'));
    const pairs = new Set();
    for (let j = 1; j < n; j++) for (let i = 0; i < j; i++)
      if (phase[i].abs().lt(0.25) && phase[j].abs().lt(0.25) && phase[i].times(phase[j]).lt(0))
        pairs.add(j * n + i);
    return pairs;
  });
  return sets.map((s, i) => {
    for (const k of s) if (sets.some((t, j) => j !== i && t.has(k))) return primes[Math.floor(k / n)];
    return null;
  });
}

test('changing the collisions at the same maximum changes the range', () => {
  for (const [heights, end] of [[[1, 2], 53], [[1.75, 2], 7], [[1.5, 2], 1181]]) {
    const { range, primes } = collisionRange(heights);
    assert.equal(range.lastPrime, end);
    assert.deepEqual(primes, [...primesThrough(end)]);
    assert.deepEqual(firstCover(heights, end), [end, end]);
    assert.deepEqual(firstCover(heights, range.previousPrime), [null, null]);
  }
  // Both rows individually straddle the peak by 29 but cannot use the
  // same prime pair until 53. A phase-only test would stop too early.
  for (const h of [1, 2]) {
    const individual = [...primesThrough(29)].map(p => constructiveSide(h, phaseRate(p)));
    assert.ok(individual.includes(-1) && individual.includes(1));
  }
  const mixed = [1, 2, 3, 5, 8, 13, 21, 34];
  const { range, primes } = collisionRange(mixed);
  const expected = firstCover(mixed, range.lastPrime);
  assert.ok(!expected.includes(null));
  assert.deepEqual(range.completed, primes.map(p => expected.filter(q => q === p).length));
});

test('invalid banks cannot fake a second witness or supply a height cutoff', () => {
  for (const h of [[], [1], [1, 1], [2, 1], [0, 1], [1 / 3, 2], [1, Infinity], [2 ** -19, 2]])
    assert.throws(() => collisionRange(h), RangeError);
});

test('selection indices can extend beyond the byte range', () => {
  const primes = [...primesThrough(1621)];
  const bank = selectPhases([2 ** -19, 70], primes);
  assert.ok(primes.length > 256);
  assert.deepEqual(row(bank, 0), primes);
  assert.deepEqual(row(bank, 1), reference(primes)(70));
});

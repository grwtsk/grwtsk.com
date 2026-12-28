import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { prefixPhases } from './colonization-prefix-fixture.mjs';
import { bankColors, collisionColors } from '../src/colonization/collisions.js';
import { projectBank } from '../src/colonization/compile.js';
import { treeField } from '../src/colonization/field.js';


function packed(width, rows) {
  return bankColors(width, Uint8Array.from(rows.flat()), rows[0].length);
}

test('the intersection size of a zero pair selects exactly one RGB channel per shared prime', () => {
  const first = [0, 1, 2, 3, 4];
  for (let common = 0; common <= 5; common++) {
    const second = first.map(p => p < common ? p : p + 5).reverse();
    const expected = Array.from({ length: 10 }, (_, p) => {
      if (p >= common) return [0, 0, 0];
      if (common === 1) return [1, 0, 0];
      if (common === 2) return [0, 1, 0];
      return [0, 0, 1];
    });
    assert.deepEqual(packed(10, [first, second]), expected);
    assert.deepEqual(collisionColors(10, [first, second]), expected);
  }
  assert.throws(() => packed(3, [[1, 0, 1]]), /Duplicate/);
  assert.throws(() => packed(3, [[0, 3]]), /Invalid column/);
  assert.throws(() => bankColors(3, Uint8Array.of(1), 2), /width/);
});

test('shared subsets agree with explicit zero pairs through all five overlap orders', () => {
  // All five-element subsets of seven columns, with repeated complete
  // selections in different orders and a column never selected.
  const rows = [];
  for (let mask = 0; mask < 128; mask++) {
    const row = Array.from({ length: 7 }, (_, i) => i).filter(i => mask & (1 << i));
    if (row.length === 5) rows.push(row);
  }
  rows.push(rows[0].toReversed(), rows[0], rows[1].toReversed());
  for (let k = 1; k <= 5; k++) {
    const subset = rows.map(row => row.slice(0, k));
    assert.deepEqual(packed(8, subset), collisionColors(8, subset));
  }
  const many = new Uint8Array(100000 * 5);
  for (let i = 0; i < many.length; i++) many[i] = i % 5;
  assert.deepEqual(bankColors(5, many, 5), Array(5).fill([0, 0, 4999950000]));
});

test('changing shared partners redistributes a fixed pair count among channels', () => {
  const rows = [[0, 1], [1, 2], [2, 3], [3, 0]];
  const other = [[0, 1], [1, 0], [2, 3], [3, 2]];
  assert.deepEqual(packed(4, rows), Array(4).fill([1, 0, 0]));
  assert.deepEqual(packed(4, other), Array(4).fill([0, 1, 0]));
  // Adding a separate component cannot recolor an existing one.
  assert.deepEqual(packed(6, [...rows, [4, 5], [4, 5]]).slice(0, 4), packed(4, rows));
});

test('column, row and within-row permutations preserve all collision colors', () => {
  const rows = [[4, 2, 3], [0, 4, 1], [0, 1, 4], [2, 1, 0], [0, 3, 2], [3, 4, 1], [4, 3, 0]];
  const rename = [4, 2, 3, 1, 0];
  const permuted = rows.toReversed().map(row => row.toReversed().map(i => rename[i]));
  const changed = packed(5, permuted);
  assert.deepEqual(rename.map(i => changed[i]), packed(5, rows));
});

test('the compiled palette follows incidence through relabeling and projection', () => {
  const data = readFileSync(new URL('../public/spectrum/freq-00.bin', import.meta.url));
  const bank = prefixPhases(data.subarray(0, 512 * 3));
  const { primes, counts, sums, picks } = bank;
  const colors = state => new Map(treeField(state).attractors.map(t => [t.label, t.color]));
  const original = projectBank(bank);
  const expected = colors(original);
  assert.equal(expected.size, primes.length);
  assert.equal(original.ordinates, bank.heights.length);
  assert.equal(treeField(original).roots.length, original.primes.length);
  const rows = Array.from(bank.heights, (_, i) =>
    picks.subarray(bank.offsets[i], bank.offsets[i + 1]));
  const direct = collisionColors(primes.length, rows);
  assert.deepEqual(primes.map(p => expected.get(p)), direct);
  assert.ok(new Set(direct.map(rgb => rgb.join(','))).size > 10);
  const reversed = projectBank({
    ...bank, primes: primes.toReversed(), counts: counts.toReversed(), sums: sums.toReversed(),
    picks: picks.map(i => primes.length - 1 - i),
  });
  assert.deepEqual(colors(reversed), expected);
  assert.deepEqual(reversed.vortex, original.vortex);
  const renamed = projectBank({ ...bank, primes: primes.toReversed() });
  assert.deepEqual(renamed.vortex.zeros, original.vortex.zeros);
  assert.notDeepEqual(renamed.vortex.roots, original.vortex.roots);
  assert.deepEqual(renamed.vortex.roots.map(m => [m.sumX, m.sumY]),
    original.vortex.roots.toReversed().map(m => [m.sumX, m.sumY]));
  const palette = colors(renamed);
  assert.deepEqual(primes.toReversed().map(p => palette.get(p)), primes.map(p => expected.get(p)));
});

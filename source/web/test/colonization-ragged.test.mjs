import assert from 'node:assert/strict';
import test from 'node:test';
import { bankCollisions, collisionColors } from '../src/colonization/collisions.js';
import { countLinks } from '../src/colonization/space.js';

function check(width, rows) {
  const picks = Uint32Array.from(rows.flat()), before = picks.slice();
  const offsets = new Uint32Array(rows.length + 1);
  rows.forEach((row, i) => { offsets[i + 1] = offsets[i] + row.length; });
  const result = bankCollisions(width, picks, offsets);
  assert.deepEqual(picks, before);
  assert.deepEqual(result.support, countLinks(width, rows));
  assert.deepEqual(result.colors, collisionColors(width, rows));
  return result.colors;
}

test('variable-length incidence agrees with direct intersections for every width from one through 31', () => {
  const rows = Array.from({ length: 31 }, (_, i) =>
    Array.from({ length: i + 1 }, (_, j) => i - j));
  rows.push(rows.at(-1).toReversed(), [37], [36, 22, 17, 4], [17, 30]);
  check(38, rows);
});

test('a pair sharing several quadruples contributes only once to each common prime', () => {
  // Many distinct sets with one shared core force the sparse posting path.
  const rows = [[1], [2, 0], [0, 1, 3], [4, 3, 2, 1], [5, 4, 3, 2, 1, 0, 7]];
  for (let i = 4; i < 24; i++) {
    for (let j = 4; j < i; j++) rows.push([1, i, 2, 0, j, 3]);
  }
  rows.push(rows[4].toReversed(), rows[8], rows[8].toReversed());
  const original = check(24, rows);
  const rename = i => (7 * i + 3) % 24;
  const other = check(24, rows.toReversed().map(row => row.toReversed().map(rename)));
  assert.deepEqual(original, original.map((_, i) => other[rename(i)]));
});

test('quadruple ownership and extra columns survive signed bits and both word boundaries', () => {
  const rows = [];
  for (let p = 1; p <= 20; p++) for (let q = 33; q <= 42; q++)
    rows.push([63, q, 31, p, 0, 32, 30, 48]);
  rows.push([0, 31, 32, 63], [31, 30, 1, 0], [32, 31, 1, 0], rows[0].toReversed());
  // The same nonempty columns use the generic traversal at width 65.
  assert.deepEqual(check(65, rows).slice(0, 64), check(64, rows));
});

test('many identical wide rows contribute their full pair multiplicity', () => {
  const n = 100_000;
  const picks = Uint8Array.from({ length: n * 8 }, (_, i) => i % 8);
  const offsets = Uint32Array.from({ length: n + 1 }, (_, i) => i * 8);
  const { colors, support } = bankCollisions(8, picks, offsets);
  assert.deepEqual(colors, Array(8).fill([0, 0, n * (n - 1) / 2]));
  assert.ok(support.every(count => count === n));
});

test('high columns survive sorting, repeated rows and overlapping quadruples', () => {
  // 256 and 0 would alias in byte storage. C(730,4) exceeds a 32-bit rank.
  for (const width of [257, 730]) {
    const h = width - 1;
    const rows = Array.from({ length: 80 }, (_, i) => [h, h - 1, 0, i + 1, h - 2, h - 3]);
    rows.push(rows[0].toReversed(), [h], [0, h], [h, 0, 1]);
    check(width, rows);
  }
});

test('large banks reuse counts across columns above the byte range', () => {
  const n = 100_000, row = [256, 255, 0, 1];
  const picks = Uint16Array.from({ length: row.length * n }, (_, i) => row[i % row.length]);
  const { colors, support } = bankCollisions(257, picks, row.length);
  for (const p of row) assert.deepEqual(colors[p], [0, 0, n * (n - 1) / 2]);
  assert.equal(support.filter(Boolean).length, 6);
});

test('variable rows must delimit complete, nonempty sets of valid columns', () => {
  const run = (ends, data = [1, 0, 1]) => () =>
    bankCollisions(3, Uint8Array.from(data), Uint32Array.from(ends));
  assert.throws(run([1, 3]), /offset/);
  assert.throws(run([0, 2]), /offset/);
  assert.throws(run([0, 2, 1, 3]), /width/);
  assert.throws(run([0, 0, 3]), /width/);
  assert.throws(run([0, 3]), /Duplicate/);
  assert.throws(run([0, 2, 3], [1, 0, 3]), /Invalid column/);
});

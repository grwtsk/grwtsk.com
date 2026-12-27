import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { selectBank } from '../src/colonization/bank.js';
import { projectBank } from '../src/colonization/compile.js';
import { treeField } from '../src/colonization/field.js';
import { growthTrace } from '../src/colonization/trace.js';

const prefix = readFileSync(new URL('../public/spectrum/freq-00.bin', import.meta.url)).subarray(0, 3 * 512);
const bank = selectBank([prefix], { limit: 97 });
const pairs = n => n * (n - 1) / 2;
const ascending = (a, b) => a - b;

// Reconstruct the unpruned support from the original rows alone. Two
// different selections can have the same level and enable different primes.
const rows = Array.from(bank.heights, (_, i) => Array.from(
  bank.picks.subarray(i * bank.count, (i + 1) * bank.count), j => bank.primes[j]));
const support = new Map(bank.primes.map(p => [p, rows.filter(row => row.includes(p))]));
const groups = new Map();
for (const row of rows) {
  const level = row.reduce((sum, p) => sum + pairs(support.get(p).length), 0);
  if (!groups.has(level)) groups.set(level, new Set());
  for (const p of row) groups.get(level).add(p);
}
const roots = [...groups.keys()].sort(ascending).map(level => [level, ...[...groups.get(level)].sort(ascending)]);
const projection = projectBank(bank);
const full = treeField({ ...projection, roots });
const compact = treeField(JSON.parse(JSON.stringify(projection)));

function rootRows(field, original = p => p) {
  return field.levels.map((level, i) => [level, ...Array.from(field.rootLabels[i], original).sort(ascending)]);
}

test('each directed pair carries its shared zero pairs and admits every root for its source', () => {
  assert.equal(projection.ordinates, rows.length);
  assert.ok(roots.some(row => row.length > bank.count + 1), 'the fixture merges distinct selections');
  assert.equal(projection.minLevel, roots[0][0]);
  assert.equal(projection.maxLevel, roots.at(-1)[0]);
  assert.deepEqual(rootRows(full), roots);
  const colors = new Map();
  for (const [p, m, rgb] of projection.primes) {
    assert.equal(m, support.get(p).length);
    assert.equal(rgb.reduce((a, b) => a + b, 0), pairs(m));
    colors.set(p, rgb);
  }
  const expected = new Map();
  for (const [p, selected] of support) {
    for (const q of bank.primes) {
      if (p === q) continue;
      const weight = pairs(selected.filter(row => row.includes(q)).length);
      if (weight) expected.set([p, q].join(), weight);
    }
  }
  for (const field of [full, compact]) {
    const unseen = new Map(expected);
    for (const { label, partner, weight, color, eligible } of field.attractors) {
      const key = [label, partner].join();
      assert.equal(weight, unseen.get(key), key);
      assert.ok(unseen.delete(key));
      assert.deepEqual(color, colors.get(label));
      const indices = field.levels.flatMap((level, i) => groups.get(level).has(label) ? [i] : []);
      assert.deepEqual(eligible, indices);
    }
    assert.equal(unseen.size, 0);
  }
});

test('retained levels agree with exhaustive 3D nearest eligible root search', () => {
  const winners = new Set();
  for (const { position, eligible } of full.attractors) {
    let best = Infinity, winner;
    for (const i of eligible) {
      const distance = Math.hypot(...position.map((x, j) => x - full.roots[i][j]));
      if (distance < best || (distance === best && full.levels[i] < full.levels[winner])) {
        winner = i;
        best = distance;
      }
    }
    if (best <= full.influence) winners.add(winner);
  }
  assert.ok(winners.size > 0 && winners.size < roots.length);
  assert.deepEqual(rootRows(compact), roots.filter((_, i) => winners.has(i)));
  assert.deepEqual(compact.roots, full.roots.filter((_, i) => winners.has(i)));
});

// Compare each directed target after undoing a relabeling. Ordering within
// a vote is immaterial, but the resulting limb coordinates must be exact.
function history(field, original = p => p) {
  const trace = growthTrace(field);
  const targets = list => list.map(({ label, partner, position, weight, color, death }) => ({
    label: original(label), partner: original(partner), position, weight, color, death,
  })).sort((a, b) => a.label - b.label || a.partner - b.partner);
  // A root's identity is its level. Child indices are relative to the first
  // non-root node so removing dormant roots has no effect on this comparison.
  const parents = trace.nodes.slice(trace.roots).map(({ parent }) =>
    parent < trace.roots ? ['root', field.levels[parent]] : ['child', parent - trace.roots]);
  return {
    parents, limbs: trace.limbs, reason: trace.reason, remaining: trace.remaining,
    iteration: trace.iteration, captures: targets(trace.targets), votes: trace.votes.slice(trace.roots).map(targets),
    colorRange: trace.colorRange, weightUnit: trace.weightUnit, collisions: field.collisions,
  };
}

const baseline = history(compact);
test('pruning preserves growth, captures and the colors of all voting targets', () => {
  assert.ok(baseline.limbs.length > 0);
  assert.ok(baseline.captures.some(t => Number.isFinite(t.death)));
  assert.ok(baseline.votes.some(row => row.some(t => t.color?.length === 3)));
  assert.deepEqual(history(full), baseline);
});

test('geometry depends only on incidence, independent of labels, storage order, heights and scores', () => {
  const n = bank.primes.length;
  // Two independent bijections on the 25-column fixture. The new prime
  // at a column need not have the same numerical rank as the column.
  const columns = bank.primes.map((_, i) => (7 * i + 3) % n);
  const labels = bank.primes.map((_, i) => bank.primes[(11 * i + 4) % n]);
  const undo = new Map(labels.map((p, i) => [p, bank.primes[i]]));
  const variants = [
    [{ primes: labels }, p => undo.get(p)],
    [{
      primes: columns.map(i => bank.primes[i]),
      counts: Uint32Array.from(columns, i => bank.counts[i]),
      sums: Float64Array.from(columns, i => bank.sums[i]),
      picks: bank.picks.map(i => columns.indexOf(i)),
    }],
    [{ picks: bank.picks.map((_, i) => bank.picks[(i + 17 * bank.count) % bank.picks.length]) }],
    [{ picks: bank.picks.map((_, i) => bank.picks[i + bank.count - 1 - 2 * (i % bank.count)]) }],
    [{
      heights: bank.heights.map((_, i) => (i + 1) ** 2),
      scores: Float64Array.from(bank.picks, () => -0.5),
      sums: bank.sums.map((_, i) => -0.5 * bank.counts[i]),
    }],
  ];
  for (const [changes, original] of variants) {
    const field = treeField(projectBank({ ...bank, ...changes }));
    assert.deepEqual(rootRows(field, original), rootRows(compact));
    assert.deepEqual(field.roots, compact.roots);
    assert.deepEqual(history(field, original), baseline);
  }
});

test('symmetric contacts coincide without a label-based displacement', () => {
  const bank = {
    heights: [1, 2], primes: [7, 2, 11], counts: [2, 2, 2],
    picks: Uint8Array.of(0, 1, 2, 2, 1, 0), count: 3,
  };
  const state = projectBank(bank);
  assert.equal(state.support.bits, 0);
  const field = treeField(JSON.parse(JSON.stringify(state)));
  assert.equal(field.roots.length, 1);
  assert.equal(field.attractors.length, 6);
  for (const point of field.attractors) {
    assert.deepEqual(point.position, [0, 0, 0]);
    assert.equal(point.weight, 1);
  }
  const empty = treeField(projectBank({
    heights: [1, 2], primes: [7, 2], counts: [1, 1], picks: Uint8Array.of(0, 1), count: 1,
  }));
  assert.equal(empty.attractors.length, 0);
  assert.equal(growthTrace(empty).reason, 'exhausted');
});

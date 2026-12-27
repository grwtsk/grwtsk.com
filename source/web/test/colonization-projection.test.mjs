import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { selectBank } from '../src/colonization/bank.js';
import { projectBank } from '../src/colonization/compile.js';
import { treeField } from '../src/colonization/field.js';
import { growthTrace } from '../src/colonization/trace.js';
import { add, pointClass } from '../src/k-theory/k0.js';

const prefix = readFileSync(new URL('../public/spectrum/freq-00.bin', import.meta.url)).subarray(0, 3 * 512);
const bank = selectBank([prefix], { limit: 97 });
const pairs = n => n * (n - 1) / 2;
const ascending = (a, b) => a - b;

// Reconstruct every selection directly from the original row indices.
const rows = Array.from(bank.heights, (_, i) => Array.from(
  bank.picks.subarray(i * bank.count, (i + 1) * bank.count), j => bank.primes[j]));
const support = new Map(bank.primes.map(p => [p, rows.filter(row => row.includes(p))]));
const projection = projectBank(bank);
const compact = treeField(JSON.parse(JSON.stringify(projection)));
const frames = rows.map(row => ({
  weights: row.map(p => ({ p, weight: '0' })), value: pointClass(row),
}));
const reference = treeField({ frames, total: add(...frames.map(frame => frame.value)) });

function checkOrigin(field, original = p => p) {
  assert.equal(field.ordinates, rows.length);
  assert.deepEqual(field.roots, [[0, 0, 0]]);
  const labels = [...support].filter(([, selected]) => selected.length).map(([p]) => p).sort(ascending);
  assert.deepEqual(field.rootLabels.map(row => row.map(original).sort(ascending)), [labels]);
  for (const point of field.attractors) assert.deepEqual(point.eligible, [0]);
}

test('only collision data and multiplicities are needed for the common origin', () => {
  assert.equal(projection.ordinates, rows.length);
  assert.equal(projection.count, bank.count);
  assert.equal(projection.first, bank.heights[0]);
  assert.equal(projection.last, bank.heights.at(-1));
  for (const key of ['roots', 'minLevel', 'meanLevel', 'maxLevel', 'balance', 'origin'])
    assert.ok(!Object.hasOwn(projection, key), key);
  checkOrigin(compact);
  checkOrigin(reference);
  assert.equal(projection.primes.reduce((sum, [, n]) => sum + n, 0), rows.length * bank.count);
  assert.deepEqual(compact.attractors, reference.attractors);
  assert.deepEqual(compact.colorRange, reference.colorRange);
  assert.equal(compact.weightUnit, reference.weightUnit);
});

test('every overlap contributes its exact RGB counts and directed target weights', () => {
  const colors = new Map(bank.primes.map(p => [p, [0, 0, 0]]));
  // Enumerate all zero pairs independently of the compiler's subset counts.
  for (let i = 0; i < rows.length; i++) {
    for (let j = 0; j < i; j++) {
      const common = rows[i].filter(p => rows[j].includes(p));
      for (const p of common) colors.get(p)[Math.min(2, common.length - 1)]++;
    }
  }
  let collisions = 0;
  for (const [p, m, rgb] of projection.primes) {
    assert.equal(m, support.get(p).length);
    assert.deepEqual(rgb, colors.get(p));
    assert.equal(rgb.reduce((a, b) => a + b, 0), pairs(m));
    collisions += pairs(m);
  }
  const expected = new Map();
  for (const [p, selected] of support) {
    const before = expected.size;
    for (const q of bank.primes) {
      if (p === q) continue;
      const weight = pairs(selected.filter(row => row.includes(q)).length);
      if (weight) expected.set([p, q].join(), weight);
    }
    if (expected.size === before && selected.length > 1)
      expected.set([p, null].join(), pairs(selected.length));
  }
  for (const field of [reference, compact]) {
    assert.equal(field.collisions, collisions);
    const unseen = new Map(expected);
    for (const { label, partner, weight, color, position } of field.attractors) {
      const key = [label, partner].join();
      assert.equal(weight, unseen.get(key), key);
      assert.ok(unseen.delete(key));
      assert.deepEqual(color, colors.get(label));
      assert.ok(Math.hypot(...position) < 1);
    }
    assert.equal(unseen.size, 0);
  }
});

// Compare each directed target after undoing a relabeling. Ordering within
// a vote is immaterial, but the resulting limb coordinates must be exact.
function history(field, original = p => p) {
  const trace = growthTrace(field);
  const targets = list => list.map(({ label, partner, position, weight, color, death }) => ({
    label: original(label), partner: original(partner), position, weight, color, death,
  })).sort((a, b) => a.label - b.label || a.partner - b.partner);
  assert.equal(trace.roots, 1);
  assert.deepEqual(trace.nodes[0], { position: [0, 0, 0], parent: -1, birth: 0 });
  const parents = trace.nodes.map(({ parent }) => parent);
  return {
    parents, limbs: trace.limbs, reason: trace.reason, remaining: trace.remaining,
    iteration: trace.iteration, captures: targets(trace.targets), votes: trace.votes.slice(trace.roots).map(targets),
    colorRange: trace.colorRange, weightUnit: trace.weightUnit, collisions: field.collisions,
  };
}

const baseline = history(compact);
test('serialized collision counts preserve growth, captures and the colors of all votes', () => {
  assert.ok(baseline.limbs.length > 0);
  assert.equal(baseline.reason, 'exhausted');
  assert.equal(baseline.remaining, 0);
  assert.equal(baseline.captures.length, compact.attractors.length);
  assert.ok(baseline.captures.every(t => Number.isFinite(t.death)));
  assert.ok(baseline.votes.some(row => row.some(t => t.color?.length === 3)));
  assert.deepEqual(history(reference), baseline);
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
    checkOrigin(field, original);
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
  assert.deepEqual(field.roots, [[0, 0, 0]]);
  assert.equal(field.attractors.length, 6);
  for (const point of field.attractors) {
    assert.deepEqual(point.position, [0, 0, 0]);
    assert.equal(point.weight, 1);
  }
  const empty = treeField(projectBank({
    heights: [1, 2], primes: [7, 2], counts: [1, 1], picks: Uint8Array.of(0, 1), count: 1,
  }));
  assert.equal(empty.attractors.length, 0);
  assert.equal(empty.ordinates, 2);
  assert.deepEqual(empty.rootLabels.map(labels => labels.toSorted(ascending)), [[2, 7]]);
  assert.deepEqual(empty.roots, [[0, 0, 0]]);
  assert.equal(growthTrace(empty).reason, 'exhausted');
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { selectBank } from '../src/colonization/bank.js';
import { projectBank as project } from '../src/colonization/compile.js';
import { treeField } from '../src/colonization/field.js';
import { growthTrace } from '../src/colonization/trace.js';
import { add, pointClass } from '../src/k-theory/k0.js';

// Compare the reference solver in its regular-polygon fixture, independently of the spectral layout.
const projectBank = bank => project(bank, { spectralRoots: false });
const prefix = readFileSync(new URL('../public/spectrum/freq-00.bin', import.meta.url)).subarray(0, 3 * 512);
const bank = selectBank([prefix], { limit: 97 });
const pairs = n => n * (n - 1) / 2;
const ascending = (a, b) => a - b;

// Reconstruct every selection directly from the original row indices.
const rows = Array.from(bank.heights, (_, i) => Array.from(
  bank.picks.subarray(bank.offsets[i], bank.offsets[i + 1]), j => bank.primes[j]));
const support = new Map(bank.primes.map(p => [p, rows.filter(row => row.includes(p))]));
const projection = projectBank(bank);
const compact = treeField(JSON.parse(JSON.stringify(projection)));
const frames = rows.map(row => ({
  weights: row.map(p => ({ p, weight: '0' })), value: pointClass(row),
}));
const reference = treeField({ frames, total: add(...frames.map(frame => frame.value)) });

// Count other zeros directly, without the compiler's triangular pair table.
// Overlaps at different pairs can have the same neighbors. Only the
// largest neighborhood matters, and a row contributes exactly once.
const neighborhoods = new Map();
for (const [i, row] of rows.entries()) {
  let largest = 0;
  for (const [k, p] of row.entries()) {
    for (const q of row.slice(0, k)) {
      const others = rows.filter((other, j) => i !== j && other.includes(p) && other.includes(q));
      largest = Math.max(largest, others.length);
    }
  }
  if (!neighborhoods.has(largest)) neighborhoods.set(largest, []);
  neighborhoods.get(largest).push(row);
}
const groups = [...neighborhoods].sort(([a], [b]) => a - b);
const classes = groups.map(([, members]) => new Set(members.flat()));
const expectedGroups = groups.map(([score, members]) => [score, members.length]);

function checkRoots(field, original = p => p) {
  assert.equal(field.ordinates, rows.length);
  assert.deepEqual(field.groups, expectedGroups);
  assert.equal(field.roots.length, classes.length);
  assert.deepEqual(field.rootLabels.map(row => row.map(original).sort(ascending)),
    classes.map(group => [...group].sort(ascending)));
  for (const { label, eligible } of field.attractors)
    assert.deepEqual(eligible, classes.flatMap((group, i) => group.has(original(label)) ? [i] : []));
}

test('the compact bit table recovers each collision group and each prime’s eligible roots', () => {
  assert.equal(projection.ordinates, rows.length);
  assert.equal(projection.incidences, bank.picks.length);
  assert.equal(projection.first, bank.heights[0]);
  assert.equal(projection.last, bank.heights.at(-1));
  for (const key of ['roots', 'minLevel', 'meanLevel', 'maxLevel', 'balance', 'origin'])
    assert.ok(!Object.hasOwn(projection, key), key);
  assert.deepEqual(projection.groups, expectedGroups);
  assert.equal(Buffer.from(projection.incidence, 'base64').length,
    Math.ceil(classes.length * bank.primes.length / 8));
  checkRoots(compact);
  checkRoots(reference);
  assert.deepEqual(compact.roots, reference.roots);
  assert.equal(projection.primes.reduce((sum, [, n]) => sum + n, 0), bank.picks.length);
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
  assert.equal(trace.roots, field.roots.length);
  assert.deepEqual(trace.nodes.slice(0, trace.roots),
    field.roots.map(position => ({ position, parent: -1, birth: 0 })));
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

test('geometry is invariant under relabeling, column permutations and rescoring', () => {
  const n = bank.primes.length;
  // Two independent bijections on the 25-column fixture. The new prime
  // at a column need not have the same numerical rank as the column.
  const columns = bank.primes.map((_, i) => (7 * i + 3) % n);
  const labels = bank.primes.map((_, i) => bank.primes[(11 * i + 4) % n]);
  const undo = new Map(labels.map((p, i) => [p, bank.primes[i]]));
  const flipped = bank.picks.slice();
  for (let r = 0; r < rows.length; r++) flipped.subarray(bank.offsets[r], bank.offsets[r + 1]).reverse();
  const variants = [
    [{ primes: labels }, p => undo.get(p)],
    [{
      primes: columns.map(i => bank.primes[i]),
      counts: Uint32Array.from(columns, i => bank.counts[i]),
      sums: Float64Array.from(columns, i => bank.sums[i]),
      picks: bank.picks.map(i => columns.indexOf(i)),
    }],
    [{ picks: flipped }],
    [{
      heights: bank.heights.map((_, i) => (i + 1) ** 2),
      scores: Float64Array.from(bank.picks, () => -0.5),
      sums: bank.sums.map((_, i) => -0.5 * bank.counts[i]),
    }],
  ];
  for (const [changes, original] of variants) {
    const field = treeField(projectBank({ ...bank, ...changes }));
    checkRoots(field, original);
    assert.deepEqual(history(field, original), baseline);
  }
});

test('permuting zeros and their selections preserves every projected byte and the growth trace', () => {
  // 73 is coprime to 512. This mixes the groups and moves both height extrema.
  const order = frames.map((_, i) => (73 * i + 17) % frames.length);
  const heights = Float64Array.from(order, i => bank.heights[i]);
  const picks = new Uint8Array(bank.picks.length), offsets = new Uint32Array(order.length + 1);
  for (const [i, r] of order.entries()) {
    const row = bank.picks.slice(bank.offsets[r], bank.offsets[r + 1]);
    picks.set(row.reverse(), offsets[i]);
    offsets[i + 1] = offsets[i] + row.length;
  }
  const shuffled = projectBank({ ...bank, heights, picks, offsets });
  assert.equal(JSON.stringify(shuffled), JSON.stringify(projection));
  assert.deepEqual(history(treeField(shuffled)), baseline);
  const reordered = treeField({ frames: order.map(i => frames[i]), total: add(...frames.map(f => f.value)) });
  assert.deepEqual(reordered, reference);
  assert.deepEqual(history(reordered), baseline);
});

test('group metadata must describe a strictly increasing partition of all zeros', () => {
  const [[score, size], [, second], ...rest] = expectedGroups;
  for (const groups of [undefined, [], [[score, size], [score, second], ...rest],
    expectedGroups.toReversed(), [[-1, size], ...expectedGroups.slice(1)],
    [[score + 0.5, size], ...expectedGroups.slice(1)],
    [...expectedGroups.slice(0, -1), [rows.length, expectedGroups.at(-1)[1]]],
    [[score, 0], ...expectedGroups.slice(1)], [[score, size + 1], ...expectedGroups.slice(1)]]) {
    assert.throws(() => treeField({ ...projection, groups }), RangeError);
  }
});

test('removing unused columns retains ties, support bits and unequal group capacities', () => {
  const input = {
    heights: [1, 2, 3, 4, 5], offsets: Uint32Array.of(0, 3, 6, 9, 12, 15),
    primes: [2, 3, 5, 7, 11, 13, 17, 19], counts: [3, 0, 4, 3, 2, 1, 1, 1],
    picks: Uint8Array.of(0, 2, 3, 0, 2, 4, 2, 3, 4, 3, 2, 0, 5, 6, 7),
  };
  const state = projectBank(input);
  assert.deepEqual(state.groups, [[0, 1], [2, 4]]);
  assert.deepEqual(treeField(state).rootLabels, [[13, 17, 19], [2, 5, 7, 11]]);
  // All four occurrences of 5 must fit in the second group.
  assert.throws(() => treeField({ ...state, groups: [[0, 2], [2, 3]] }), /Invalid root support/);
  assert.throws(() => projectBank({ ...input, heights: input.heights.slice(1) }), RangeError);
});

test('invalid support lengths and empty root or column incidence are rejected', () => {
  const bytes = Buffer.from(projection.incidence, 'base64');
  assert.throws(() => treeField({ ...projection, incidence: '' }), RangeError);
  assert.throws(() => treeField({ ...projection, incidence: Buffer.alloc(bytes.length).toString('base64') }),
    /Empty root/);
  for (let bit = 0; bit < bytes.length * 8; bit += bank.primes.length)
    bytes[bit >>> 3] &= ~(1 << (bit & 7));
  assert.throws(() => treeField({ ...projection, incidence: bytes.toString('base64') }), /Invalid root/);
});

test('symmetric contacts coincide without a label-based displacement', () => {
  const bank = {
    heights: [1, 2], primes: [7, 2, 11], counts: [2, 2, 2],
    picks: Uint8Array.of(0, 1, 2, 2, 1, 0), offsets: Uint32Array.of(0, 3, 6),
  };
  const state = projectBank(bank);
  assert.equal(state.support.bits, 0);
  const field = treeField(JSON.parse(JSON.stringify(state)));
  assert.equal(field.roots.length, 1);
  assert.deepEqual(field.groups, [[1, 2]]);
  assert.deepEqual(field.rootLabels, [bank.primes]);
  assert.equal(field.attractors.length, 6);
  for (const point of field.attractors) {
    assert.deepEqual(point.position, [0, 0, 0]);
    assert.equal(point.weight, 1);
  }
  const empty = treeField(projectBank({
    heights: [1, 2], primes: [7, 2], counts: [1, 1], picks: Uint8Array.of(0, 1), offsets: Uint32Array.of(0, 1, 2),
  }));
  assert.equal(empty.attractors.length, 0);
  assert.equal(empty.ordinates, 2);
  assert.deepEqual(empty.groups, [[0, 2]]);
  assert.deepEqual(empty.rootLabels, [[7, 2]]);
  assert.deepEqual(empty.roots, field.roots);
  assert.equal(growthTrace(empty).reason, 'exhausted');
});

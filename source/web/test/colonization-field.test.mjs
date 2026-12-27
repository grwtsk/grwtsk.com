import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkpoints } from '../src/chamber/score/apertures.js';
import { prefixState, treeField } from '../src/colonization/field.js';
import { createColony } from '../src/colonization/model.js';
import { sourceAxis, sourcePosition, sourceY } from '../src/colonization/space.js';
import { createAffine } from '../src/domain/affine.js';
import { decodePrefix } from '../src/domain/spectral-prefix.js';
import { add, pointClass, primesThrough } from '../src/k-theory/k0.js';

const count = checkpoints.at(-1)[1];
const prefix = readFileSync(new URL('../public/spectrum/freq-00.bin', import.meta.url)).subarray(0, 3 * count);
const state = prefixState(prefix);

test('each decimal height equals the exact dyadic value decoded by WebAssembly', () => {
  const wasm = new WebAssembly.Module(readFileSync(new URL('../public/affine.wasm', import.meta.url)));
  const affine = createAffine(wasm, { userCount: 0 });
  affine.begin(1, count);
  affine.feed(0, prefix.subarray(0, 5));
  affine.feed(0, prefix.subarray(5));
  const heights = decodePrefix(prefix);
  // Every multiple of 2^-19 has a terminating decimal expansion within 19 places.
  assert.deepEqual(heights, Array.from(affine.finish(), x => x.toFixed(19)));
  assert.deepEqual(decodePrefix(Uint8Array.of(1, 0, 0, 255, 255, 255)),
    [(2 ** -19).toFixed(19), (32).toFixed(19)]);
});

test('incomplete, empty and non-increasing packed prefixes are rejected', () => {
  const repeated = Uint8Array.from(prefix);
  repeated.fill(0, 3, 6);
  for (const bad of [null, [], new Uint8Array(), new Uint16Array(3), prefix.subarray(1),
    prefix.subarray(2), new Uint8Array(3), repeated]) {
    assert.throws(() => decodePrefix(bad), RangeError);
    assert.throws(() => prefixState(bad), RangeError);
  }
});

test('prefix selection ranks the observed heights and preserves the full class', () => {
  const heights = decodePrefix(prefix);
  const primes = [...primesThrough(state.limit)];
  assert.equal(state.frames.length, heights.length);
  for (const [i, frame] of state.frames.entries()) {
    assert.deepEqual(frame.heights, [heights[i]]);
    const score = p => -Math.cos(Number(heights[i]) * Math.log(p));
    const expected = primes.toSorted((a, b) => score(b) - score(a) || a - b).slice(0, state.count);
    assert.deepEqual(frame.weights.map(term => term.p), expected);
    for (const { p, weight } of frame.weights) assert.ok(Math.abs(Number(weight) - score(p)) < 1e-11);
    assert.deepEqual(frame.value, pointClass(expected));
  }
  assert.deepEqual(state.total, add(...state.frames.map(frame => frame.value)));
  assert.equal(state.total.reduce((sum, [, n]) => sum + Number(n), 0), heights.length * state.count);
});

const rows = state.frames.map(frame => frame.weights.map(term => term.p));
const pairs = n => n * (n - 1) / 2;
const masses = new Map(state.total.map(([p, n]) => [p, pairs(Number(n))]));
const field = treeField(state);

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-11, `${actual} differs from ${expected}`);
}

test('each directed target counts exactly the zero pairs sharing both labels', () => {
  const before = structuredClone(state);
  assert.deepEqual(treeField(state), field);
  assert.deepEqual(state, before);
  assert.equal(field.collisions, 76);
  assert.deepEqual(new Set(field.attractors.map(t => t.label)),
    new Set([...masses.keys()].filter(p => masses.get(p) > 0)));
  for (const [p, mass] of masses) {
    const partners = new Map();
    for (const q of masses.keys()) {
      if (q === p) continue;
      const common = rows.filter(row => row.includes(p) && row.includes(q));
      if (common.length >= 2) partners.set(q, pairs(common.length));
    }
    if (mass && !partners.size) partners.set(null, mass);
    const targets = field.attractors.filter(t => t.label === p);
    assert.equal(targets.length, partners.size);
    assert.deepEqual(new Map(targets.map(t => [t.partner, t.weight])), partners);
  }
});

test('zero latitudes keep both poles, the equator and the vertical centroid with repeated levels', () => {
  const data = selection([[2, 3], [2, 3], [2, 5], [2, 5], [2, 7], [3, 11], [3, 13], [11, 13]]);
  const levels = [16, 16, 11, 11, 10, 7, 7, 2];
  const axis = sourceAxis(levels);
  assert.equal(axis.minLevel, 2);
  assert.equal(axis.meanLevel, 10);
  assert.equal(axis.maxLevel, 16);
  // Before balancing, the two interior coordinates are -3/8 and 1/6.
  // Including multiplicities gives a sum of 7/12 and a correction divisor of 215/288.
  near(axis.balance, 168 / 215);
  const expected = new Map([[2, -1], [7, -24 / 43], [10, 0], [11, 5 / 86], [16, 1]]);
  const { roots, levels: distinct } = treeField(data);
  assert.deepEqual(distinct, [...expected.keys()]);
  for (const [i, level] of distinct.entries()) {
    const [x, y, z] = roots[i];
    assert.deepEqual(roots[i], sourcePosition(level, axis));
    near(Math.hypot(x, y, z), 1);
    near(y, expected.get(level));
    near(sourceY(level, axis), expected.get(level));
  }
  near(Math.hypot(roots[2][0], roots[2][2]), 1);
  near(levels.reduce((sum, level) => sum + roots[distinct.indexOf(level)][1], 0) / levels.length, 0);
});

test('the source axis stays monotone when balancing would collapse or reverse levels', () => {
  for (const levels of [[4, 4, 4], [1, 1, 2, 4], [1, 1, 2, 6]]) {
    const axis = sourceAxis(levels);
    assert.equal(axis.balance, 0);
    assert.equal(sourceY(axis.meanLevel, axis), 0);
    const positions = [...new Set(levels)].map(level => sourceY(level, axis));
    assert.ok(positions.every((y, i) => Math.abs(y) <= 1 && (!i || y > positions[i - 1])));
  }
});

test('roots combine equal collision levels and eligibility follows the source label', () => {
  const groups = new Map();
  const rowLevels = [];
  for (const row of rows) {
    const level = row.reduce((n, p) => n + masses.get(p), 0);
    rowLevels.push(level);
    if (!groups.has(level)) groups.set(level, new Set());
    for (const p of row) groups.get(level).add(p);
  }
  const levels = [...groups.keys()].sort((a, b) => a - b);
  assert.ok(levels.length < rows.length);
  assert.deepEqual(field.levels, levels);
  assert.deepEqual(field.rootLabels.map(labels => new Set(labels)), levels.map(level => groups.get(level)));
  assert.equal(field.roots.length, levels.length);
  const axis = sourceAxis(rowLevels);
  assert.deepEqual(field.roots[0], [0, -1, 0]);
  assert.deepEqual(field.roots.at(-1), [0, 1, 0]);
  for (const [i, [x, y, z]] of field.roots.entries()) {
    assert.deepEqual(field.roots[i], sourcePosition(levels[i], axis));
    near(Math.hypot(x, y, z), 1);
    near(y, sourceY(levels[i], axis));
  }
  for (const { label, eligible } of field.attractors) {
    const expected = levels.flatMap((level, i) => groups.get(level).has(label) ? [i] : []);
    assert.deepEqual(eligible, expected);
  }
});

test('undoing the ball projection yields standardized differences and pair overlaps', () => {
  const targets = field.attractors;
  const colors = new Map(targets.map(t => [t.label, t.color]));
  const raw = targets.map(({ label: p, partner: q, weight, position }) => {
    if (q === null) return [0, 0, 0];
    const reverse = targets.find(t => t.label === q && t.partner === p);
    near(reverse.position[0], -position[0]);
    near(reverse.position[1], position[1]);
    near(reverse.position[2], -position[2]);
    const difference = c => colors.get(p)[c] / masses.get(p) - colors.get(q)[c] / masses.get(q);
    return [difference(1), weight / (masses.get(p) + masses.get(q) - weight), difference(2)];
  });
  const average = values => values.reduce((sum, x) => sum + x, 0) / values.length;
  const means = [0, 1, 2].map(c => average(raw.map(v => v[c])));
  const deviations = means.map((mean, c) => Math.sqrt(average(raw.map(v => (v[c] - mean) ** 2))));
  for (const [i, { position }] of targets.entries()) {
    assert.equal(position.length, 3);
    const radius = Math.hypot(...position);
    assert.ok(radius < 1);
    for (let c = 0; c < 3; c++)
      near(position[c] / Math.sqrt(1 - radius ** 2), (raw[i][c] - means[c]) / deviations[c]);
  }
});

function selection(rows) {
  const frames = rows.map(row => ({
    weights: row.map(p => ({ p, weight: '0' })), value: pointClass(row),
  }));
  return { frames, total: add(...frames.map(frame => frame.value)) };
}

test('isolated primes contribute to the display ranges while singletons do not', () => {
  const data = selection([[2, 3], [2, 3], [2, 5], [3, 7], [5, 11]]);
  // Both 2 and 3 carry [2, 1, 0]. Only 5 supplies the red endpoint.
  assert.deepEqual(treeField(data).colorRange, [[2 / 3, 1], [0, 1 / 3], [0, 1]]);
});

test('fixed selections ignore heights, spectral scores and numerical prime order', () => {
  const rescored = structuredClone(state);
  for (const [i, frame] of rescored.frames.entries()) {
    frame.heights = [String(i + 1)];
    for (const observation of frame.weights) observation.weight = i % 2 ? '-1' : '1';
  }
  assert.deepEqual(treeField(rescored), field);
  const primes = [...masses.keys()];
  const rename = new Map(primes.map((p, i) => [p, primes.at(-i - 1)]));
  rename.set(null, null);
  const renamed = treeField(selection(rows.map(row => row.map(p => rename.get(p)))));
  assert.deepEqual(renamed.roots, field.roots);
  assert.equal(renamed.attractors.length, field.attractors.length);
  for (const { label, partner, position, weight, eligible, color } of field.attractors) {
    const target = renamed.attractors.find(t => t.label === rename.get(label) && t.partner === rename.get(partner));
    assert.equal(target.weight, weight);
    assert.deepEqual(target.color, color);
    assert.deepEqual(target.eligible, eligible);
    for (let c = 0; c < 3; c++) near(target.position[c], position[c]);
  }
});

test('rewiring the same class changes its geometry and constant axes stay finite', () => {
  const paired = selection([[2, 3], [2, 3], [5, 7], [5, 7], [11, 13], [11, 13]]);
  const crossed = selection([[2, 3], [2, 5], [3, 7], [5, 7], [11, 13], [11, 13]]);
  assert.deepEqual(crossed.total, paired.total);
  const uniform = treeField(paired), split = treeField(crossed);
  assert.deepEqual(uniform.roots, [[0, 0, 0]]);
  assert.deepEqual(split.roots, uniform.roots);
  assert.equal(uniform.attractors.length, 6);
  assert.equal(split.attractors.length, 6);
  for (const t of uniform.attractors) assert.equal(Math.hypot(...t.position), 0);
  for (const { label, partner, position: [x, y, z] } of split.attractors) {
    near(x, 0);
    near(z, 0);
    if (label < 11) {
      assert.equal(partner, null);
      assert.ok(y < 0);
    } else {
      assert.equal(partner, label === 11 ? 13 : 11);
      assert.ok(y > 0);
    }
  }
});

test('the prefix grows from eligible levels and finishes within the solver limits', () => {
  const colony = createColony(field);
  const activeAtStart = field.attractors.map(({ position, eligible }) =>
    Number(eligible.every(i => Math.hypot(...position.map((x, j) => x - field.roots[i][j])) > field.kill)));
  assert.deepEqual([...colony.active], activeAtStart);
  assert.equal(colony.nodes.length, field.roots.length);
  for (let i = 0; i < field.maxSteps && !colony.done; i++) colony.advance();
  assert.ok(colony.done);
  assert.ok(['stalled', 'exhausted'].includes(colony.reason));
  assert.ok(colony.nodes.length > field.roots.length);
  for (const { position, parent } of colony.nodes) {
    if (parent >= 0 && parent < field.roots.length)
      assert.ok(Math.hypot(...position) < 1, 'a root step must enter the sphere');
  }
  assert.equal(colony.remaining, colony.active.reduce((sum, v) => sum + v, 0));
});

test('the projection rejects ineffective classes, duplicate selections and invalid observations', () => {
  for (const total of [[], [[2, 0]], [[2, -1]], [[4, 2]]])
    assert.throws(() => treeField({ ...state, total }), RangeError);
  assert.throws(() => treeField({ ...state, frames: [] }), /Missing point observation/);
  const duplicate = structuredClone(state);
  duplicate.frames[0].weights.push(duplicate.frames[0].weights[0]);
  assert.throws(() => treeField(duplicate), /Duplicate/);
  for (const weight of [null, false, '', ' ', 'NaN', 'Infinity', '-1.5', '1.01']) {
    const invalid = structuredClone(state);
    invalid.frames[0].weights[0].weight = weight;
    assert.throws(() => treeField(invalid), /Invalid observation/);
  }
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkpoints } from '../src/chamber/score/apertures.js';
import { prefixState, treeField } from '../src/colonization/field.js';
import { createColony } from '../src/colonization/model.js';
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
});

function populations(field) {
  const result = new Map();
  for (const { label } of field.attractors) result.set(label, 1 + (result.get(label) ?? 0));
  return result;
}

test('each K₀ sector gets its exact cumulative allocation and collision-weighted vote', () => {
  const before = structuredClone(state);
  const mass = state.total.reduce((sum, [, n]) => sum + BigInt(n), 0n);
  assert.equal(mass, BigInt(state.frames.length * state.count));
  const samples = Number(3n * mass + 1n);
  const field = treeField(state, { samples });
  assert.deepEqual(field, treeField(state, { samples }));
  assert.equal(field.attractors.length, samples);
  const labels = populations(field);
  assert.deepEqual([...labels.keys()], state.total.map(([p]) => p));
  const votes = state.frames.flatMap(frame => frame.weights);
  let cumulative = 0n, allocated = 0;
  for (const [p, n] of state.total) {
    cumulative += BigInt(n);
    const end = Number(BigInt(samples) * cumulative / mass);
    assert.equal(labels.get(p), end - allocated);
    const contributions = votes.filter(term => term.p === p);
    assert.equal(BigInt(contributions.length), BigInt(n));
    const mean = contributions.reduce((sum, term) => sum + Number(term.weight), 0) / contributions.length;
    for (const point of field.attractors.slice(allocated, end)) {
      assert.equal(point.label, p);
      assert.equal(point.weight, contributions.length * (1 + mean));
      assert.deepEqual(point.eligible, state.frames.flatMap(({ weights }, i) => weights.some(t => t.p === p) ? [i] : []));
    }
    allocated = end;
  }
  assert.equal(allocated, samples);
  assert.deepEqual(state, before);
});

test('a one-unit difference between large coefficients survives exact sample allocation', () => {
  const n = 2n ** 60n;
  const data = {
    total: [[2, String(n - 1n)], [3, String(n)]],
    frames: [{ weights: [{ p: 2, weight: '1' }, { p: 3, weight: '1' }] }],
  };
  // The first label has strictly less than half the total mass.
  const field = treeField(data, { samples: 2 });
  assert.deepEqual(populations(field), new Map([[3, 2]]));
});

// Independently read the reversed digits as one base-b fraction.
function fraction(i, base) {
  const digits = i.toString(base);
  return parseInt([...digits].reverse().join(''), base) / base ** digits.length;
}

test('the unit ball contains only equal-volume samples in the exact angular sectors', () => {
  const field = treeField(state);
  const heights = decodePrefix(prefix).map(Number);
  assert.deepEqual(field.heights, heights);
  assert.deepEqual(field.roots, heights.map(h => [0, -1 + (h - heights[0]) / (4 * (heights.at(-1) - heights[0])), 0]));
  assert.equal(field.attractors.length, 3800);
  assert.deepEqual(field, treeField(state));
  const mass = state.frames.length * state.count;
  const sectors = new Map();
  let start = 0;
  for (const [p, n] of state.total) {
    const end = start + Number(n);
    sectors.set(p, [start / mass, end / mass]);
    start = end;
  }
  const seen = new Set(), octants = new Set();
  for (const [i, { position, label, weight }] of field.attractors.entries()) {
    assert.ok(sectors.has(label));
    seen.add(label);
    assert.equal(position.length, 3);
    assert.ok(position.every(Number.isFinite));
    assert.ok(Number.isFinite(weight) && weight > 0);
    const [x, y, z] = position;
    const r = Math.hypot(x, y, z);
    assert.ok(r > 0 && r <= 1);
    // Cubic radius and the cosine of inclination have uniform volume coordinates.
    assert.ok(Math.abs(r ** 3 - fraction(i + 1, 2)) < 1e-12);
    assert.ok(Math.abs((1 + y / r) / 2 - fraction(i + 1, 3)) < 1e-12);
    const azimuth = (1 + Math.atan2(z, x) / (2 * Math.PI)) % 1;
    const [lo, hi] = sectors.get(label);
    assert.ok(lo <= azimuth && azimuth < hi, `point ${i} lies outside the sector for ${label}`);
    octants.add(position.map(v => Number(v > 0)).join(''));
  }
  assert.equal(octants.size, 8);
  assert.deepEqual(seen, new Set(sectors.keys()));
});

test('unordered zero pairs count once per shared prime, including multiple shared primes', () => {
  const field = treeField(state);
  let pairs = 0;
  for (const [i, frame] of state.frames.entries()) {
    for (const other of state.frames.slice(i + 1)) {
      for (const { p } of frame.weights) if (other.weights.some(t => t.p === p)) pairs++;
    }
  }
  assert.equal(pairs, 76);
  assert.equal(field.collisions, pairs);
  assert.deepEqual(field.attractors.find(a => a.label === 2).eligible, [0, 6, 9, 12]);
  const duplicate = structuredClone(state);
  duplicate.frames[0].weights.push(duplicate.frames[0].weights[0]);
  assert.throws(() => treeField(duplicate), /Duplicate/);
});

test('every zero root grows and all prime sectors receive eligible branches', () => {
  const field = treeField(state);
  const colony = createColony(field);
  const activeAtStart = field.attractors.map(({ position, eligible }) =>
    Number(eligible.every(i => Math.hypot(...position.map((x, j) => x - field.roots[i][j])) > field.kill)));
  assert.deepEqual([...colony.active], activeAtStart);
  assert.equal(colony.nodes.length, field.heights.length);
  assert.equal(colony.advance(), field.roots.length);
  for (let i = 0; i < field.maxSteps && !colony.done; i++) colony.advance();
  assert.ok(colony.done);
  assert.equal(colony.reason, 'stalled');
  assert.equal(colony.nodes.length, 8794);
  assert.equal(colony.nodes.at(-1).birth, 76);
  assert.equal(colony.remaining, 240);
  assert.ok(colony.iteration <= field.maxSteps);
  assert.ok(colony.nodes.length > field.roots.length && colony.nodes.length <= field.maxNodes);
  assert.ok(colony.nodes.some(node => node.position[1] > 0));
  assert.ok(colony.remaining < field.attractors.length / 2);
  assert.equal(colony.remaining, colony.active.reduce((sum, v) => sum + v, 0));
  const captured = field.attractors.filter((_, i) => !colony.active[i]);
  assert.deepEqual(new Set(captured.map(a => a.label)), new Set(state.total.map(([p]) => p)));
});

test('the projection rejects invalid budgets, ineffective classes and invalid observations', () => {
  for (const samples of [-1, 0, 1.5, 50_001, Infinity])
    assert.throws(() => treeField(state, { samples }), RangeError);
  for (const total of [[], [[2, 0]], [[2, -1]], [[4, 2]]])
    assert.throws(() => treeField({ ...state, total }), RangeError);
  assert.throws(() => treeField({ ...state, frames: [] }), /Missing point observation/);
  assert.throws(() => treeField({
    total: [[2, 1]], frames: [{ weights: [{ p: 2, weight: '-1' }] }],
  }), /positive weight/);
  for (const weight of [null, false, '', ' ', 'NaN', 'Infinity', '-1.5', '1.01']) {
    const invalid = structuredClone(state);
    invalid.frames[0].weights[0].weight = weight;
    assert.throws(() => treeField(invalid), /Invalid observation/);
  }
});

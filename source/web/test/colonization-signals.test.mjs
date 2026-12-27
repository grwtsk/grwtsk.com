import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkpoints } from '../src/chamber/score/apertures.js';
import { prefixState, treeField } from '../src/colonization/field.js';
import { channelRanges } from '../src/colonization/collisions.js';
import { branchSignals, charcoal, displayColor, stretchChannels, white } from '../src/colonization/signals.js';
import { growthTrace } from '../src/colonization/trace.js';
import { primesThrough } from '../src/k-theory/k0.js';

const bank = readFileSync(new URL('../public/spectrum/freq-00.bin', import.meta.url));
const state = prefixState(bank.subarray(0, 3 * checkpoints.at(-1)[1]));
const trace = growthTrace(treeField(state));
const signals = branchSignals(trace);

const sum = values => values.reduce((a, b) => a + b, 0);
function near(actual, expected, tolerance = 1e-12) {
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    `${actual} differs from ${expected}`);
}

// Enumerate each unordered pair of zeros directly on the short prefix.
function pairColors({ frames, total }) {
  const colors = new Map(total.map(([p]) => [p, [0, 0, 0]]));
  const rows = frames.map(({ weights }) => new Set(weights.map(({ p }) => p)));
  for (let i = 0; i < rows.length; i++) {
    for (let j = 0; j < i; j++) {
      const shared = [...rows[i]].filter(p => rows[j].has(p));
      for (const p of shared) colors.get(p)[Math.min(2, shared.length - 1)]++;
    }
  }
  return colors;
}

const expected = pairColors(state);

test('prime colors count shared selections independently of sample budgets and spectral scores', () => {
  const counts = new Map(state.total.map(([p, count]) => [p, Number(count)]));
  const rescored = structuredClone(state);
  for (const frame of rescored.frames)
    for (const observation of frame.weights) observation.weight = '0';
  const adjusted = treeField(rescored).attractors;
  const reference = treeField(state).attractors;
  assert.ok(adjusted.some((target, i) => target.weight !== reference[i].weight));
  const sampled = treeField(state, { samples: 3 * sum([...counts.values()]) + 1 }).attractors;
  assert.notEqual(sampled.length, reference.length);
  assert.equal(sum([...expected.values()].map(sum)), 76);
  for (const targets of [reference, sampled, adjusted, trace.targets]) {
    const labels = new Set();
    for (const target of targets) {
      const { label, color } = target;
      const m = counts.get(label);
      assert.ok(!('phase' in target));
      assert.deepEqual(color, expected.get(label));
      assert.equal(sum(color), m * (m - 1) / 2);
      labels.add(label);
    }
    assert.deepEqual(labels, new Set(counts.keys()));
  }
  assert.ok([...expected.values()].some(rgb => sum(rgb) === 0));
});

test('uncolored and zero-collision votes supply size only', () => {
  const nodes = [-1, 0, 0, 0].map(parent => ({ parent }));
  const votes = [[], [{ weight: 7 }], [{ weight: 11, color: [0, 0, 0] }],
    [{ weight: 19, color: [1, 2, 3] }]];
  const result = branchSignals({ nodes, votes });
  assert.deepEqual(result.map(signal => signal.weight), [37, 7, 11, 19]);
  assert.deepEqual(result.map(signal => signal.rgb), [[1, 2, 3], [0, 0, 0], [0, 0, 0], [1, 2, 3]]);
  for (const dark of [false, true])
    for (const i of [1, 2]) assert.equal(displayColor(result[i], dark).getHex(), dark ? white : charcoal);
});

test('reweighting or moving a fixed trace cannot recolor a branch', () => {
  const nodes = [-1, 0, 1, 1].map((parent, i) => ({ parent, position: [0, i, 0] }));
  const votes = [[], [], [
    { weight: 2, position: [0, 1, 0], color: [1, 2, 0] },
    { weight: 5, position: [3, 2, 0], color: [3, 1, 2] },
  ], [{ weight: 3, position: [2, 1, 0], color: [2, 3, 5] }]];
  const original = structuredClone(votes);
  const before = branchSignals({ nodes, votes });
  assert.deepEqual(before.map(s => s.rgb), [[6, 6, 7], [6, 6, 7], [4, 3, 2], [2, 3, 5]]);
  assert.deepEqual(votes, original);
  for (const node of nodes) node.position = [node.position[1], -3, 4];
  for (const vote of votes.flat()) {
    vote.position = [10, -2, 0.5];
    vote.weight **= 2;
  }
  const after = branchSignals({ nodes, votes });
  assert.equal(before[0].weight, 10);
  assert.equal(after[0].weight, 38);
  assert.deepEqual(after.map(s => s.rgb), before.map(s => s.rgb));
});

test('interior votes add no extra weight or color at a fork or along an unbranched stem', () => {
  const nodes = [-1, 0, 1, 1, 3, 3, -1].map(parent => ({ parent }));
  const red = { color: [6, 0, 0], weight: 2 };
  const green = { color: [0, 10, 0], weight: 3 };
  const blue = { color: [0, 0, 1], weight: 5 };
  const votes = [[], [red, green, blue], [red], [blue], [green], [blue], []];
  const result = branchSignals({ nodes, votes });
  assert.equal(result[0].weight, 10);
  assert.equal(result[1].weight, 10);
  assert.equal(result[3].weight, 8);
  assert.deepEqual(result[0].rgb, [6, 10, 1]);
  assert.deepEqual(result[1].rgb, [6, 10, 1]);
  assert.deepEqual(result[3].rgb, [0, 10, 1]);
  assert.equal(result[6].weight, 0);
  assert.deepEqual(result[6].rgb, [0, 0, 0]);
  votes[1] = [{ weight: 10000, color: [100, 200, 690] }];
  votes[3] = [];
  assert.deepEqual(branchSignals({ nodes, votes }), result);
});

test('joints conserve growth weight and integer RGB separately, with every prime represented at a tip', () => {
  const children = trace.nodes.map(() => []);
  const roots = [], tips = [], primes = new Set();
  trace.nodes.forEach(({ parent }, i) => {
    if (parent < 0) roots.push(i);
    else children[parent].push(i);
  });
  assert.equal(signals.length, trace.nodes.length);
  for (const [i, { leaf, rgb, weight }] of signals.entries()) {
    assert.ok(rgb.every(count => Number.isSafeInteger(count) && count >= 0));
    const descendants = children[i];
    assert.equal(leaf, descendants.length === 0);
    if (descendants.length) {
      near(weight, sum(descendants.map(child => signals[child].weight)));
      for (let c = 0; c < 3; c++) assert.equal(rgb[c], sum(descendants.map(child => signals[child].rgb[c])));
      continue;
    }
    tips.push(i);
    const votes = trace.votes[i];
    assert.ok(votes.length > 0);
    assert.equal(new Set(votes).size, votes.length);
    for (const vote of votes) primes.add(vote.label);
    near(weight, sum(votes.map(v => v.weight)));
    const colors = votes.map(v => expected.get(v.label));
    assert.deepEqual(rgb, [0, 1, 2].map(c => sum(colors.map(color => color[c]))));
  }
  assert.deepEqual(primes, new Set(primesThrough(state.limit)));
  near(sum(roots.map(i => signals[i].weight)), sum(tips.map(i => signals[i].weight)));
  for (let c = 0; c < 3; c++)
    assert.equal(sum(roots.map(i => signals[i].rgb[c])), sum(tips.map(i => signals[i].rgb[c])));
});

test('display scales the three shares linearly only after the integer merge', () => {
  const a = [20, 8, 4], b = [4, 8, 4];
  const range = channelRanges([a, b, [0, 0, 0]]);
  assert.deepEqual(range, [[0.25, 0.625], [0.25, 0.5], [0.125, 0.25]]);
  assert.deepEqual(stretchChannels(a, range), [1, 0, 0]);
  assert.deepEqual(stretchChannels(b, range), [0, 1, 1]);
  const nodes = [-1, 0, 0].map(parent => ({ parent }));
  const votes = [[], [{ color: a, weight: 1 }], [{ color: b, weight: 100 }]];
  const joint = branchSignals({ nodes, votes })[0];
  assert.deepEqual(joint.rgb, [24, 16, 8]);
  const scaled = stretchChannels(joint.rgb, range);
  for (let c = 0; c < 3; c++) near(scaled[c], [2 / 3, 1 / 3, 1 / 3][c]);
  for (const dark of [false, true])
    assert.deepEqual(displayColor(joint, dark, undefined, range), displayColor({ rgb: scaled }, dark));
  assert.deepEqual(joint.rgb, [24, 16, 8]);
  assert.deepEqual(stretchChannels([0, 0, 0], range), [0, 0, 0]);
  assert.deepEqual(stretchChannels(a, channelRanges([a])), [0.625, 0.25, 0.125]);
  assert.deepEqual(channelRanges([]), [[0, 1], [0, 1], [0, 1]]);
});

test('the full prime set fixes display ranges even if only one target is sampled', () => {
  const range = channelRanges(expected.values());
  assert.deepEqual(treeField(state, { samples: 1 }).colorRange, range);
  assert.deepEqual(trace.colorRange, range);
});

test('the presentation bounds contrast on both backgrounds without changing the additive data', () => {
  const linear = c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const extremes = [[0, 0, 0], [1, 1, 1], [0, 0, 1], [1, 1, 0], [1e14, 1, 0]].map(rgb => ({ rgb }));
  const before = structuredClone(signals);
  for (const dark of [false, true]) {
    const background = dark ? charcoal : white;
    const paper = luminance([16, 8, 0].map(shift => linear(((background >> shift) & 255) / 255)));
    for (const signal of [...signals, ...extremes]) {
      const color = displayColor(signal, dark).toArray();
      assert.ok(color.every(channel => channel >= 0 && channel <= 1 + Number.EPSILON));
      const ink = luminance(color);
      const contrast = (Math.max(ink, paper) + 0.05) / (Math.min(ink, paper) + 0.05);
      assert.ok(contrast >= 3.5);
    }
  }
  assert.deepEqual(signals, before);
});

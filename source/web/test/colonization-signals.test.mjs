import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkpoints } from '../src/chamber/score/apertures.js';
import { prefixState } from './colonization-prefix-fixture.mjs';
import { treeField } from '../src/colonization/field.js';
import { channelRanges } from '../src/colonization/collisions.js';
import { branchSignals, charcoal, displayColor, stretchChannels, white } from '../src/colonization/signals.js';
import { growthTrace } from '../src/colonization/trace.js';

const bank = readFileSync(new URL('../public/spectrum/freq-00.bin', import.meta.url));
const state = prefixState(bank.subarray(0, 3 * checkpoints.at(-1)[1]));
const field = treeField(state);
const trace = growthTrace(field);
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

test('every colliding prime carries the exact RGB counts of shared zero pairs', () => {
  const labels = new Set();
  for (const [p, count] of state.total) {
    const m = Number(count);
    assert.equal(sum(expected.get(p)), m * (m - 1) / 2);
    if (m > 1) labels.add(p);
  }
  const channels = [0, 1, 2].map(c => sum([...expected.values()].map(color => color[c])));
  assert.deepEqual(channels, [39, 34, 3]);
  assert.equal(field.collisions, sum(channels));
  for (const targets of [field.attractors, trace.targets]) {
    assert.deepEqual(new Set(targets.map(t => t.label)), labels);
    for (const target of targets) {
      assert.ok(!('phase' in target));
      assert.deepEqual(target.color, expected.get(target.label));
    }
  }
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

test('joints conserve the growth weight and integer RGB of terminal votes separately', () => {
  const children = trace.nodes.map(() => []);
  const roots = [], tips = [];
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
    if (trace.nodes[i].parent < 0) {
      assert.deepEqual(rgb, [0, 0, 0]);
      assert.equal(weight, 0);
      continue;
    }
    tips.push(i);
    const votes = trace.votes[i];
    assert.ok(votes.length > 0);
    assert.equal(new Set(votes).size, votes.length);
    near(weight, sum(votes.map(v => v.weight)));
    const colors = votes.map(v => expected.get(v.label));
    assert.deepEqual(rgb, [0, 1, 2].map(c => sum(colors.map(color => color[c]))));
  }
  assert.ok(tips.length > 0);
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
  for (const dark of [false, true]) {
    const tone = rgb => displayColor({ rgb }, dark, undefined, range).r;
    near(tone(joint.rgb), (2 * tone(a) + tone(b)) / 3);
    assert.ok(dark ? tone(a) < tone(b) : tone(a) > tone(b));
  }
  assert.deepEqual(joint.rgb, [24, 16, 8]);
  assert.deepEqual(stretchChannels([0, 0, 0], range), [0, 0, 0]);
  assert.deepEqual(stretchChannels(a, channelRanges([a])), [0.625, 0.25, 0.125]);
  assert.deepEqual(channelRanges([]), [[0, 1], [0, 1], [0, 1]]);
});

test('all three collision channels contribute to the grey level after addition', () => {
  const primaries = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const range = channelRanges(primaries);
  const floor = displayColor({ rgb: [0, 0, 0] }, false).r;
  for (const dark of [false, true]) {
    const tone = rgb => displayColor({ rgb }, dark, undefined, range).r;
    const levels = primaries.map(tone);
    for (const [i, y] of [0.2126, 0.7152, 0.0722].entries())
      near(levels[i], dark ? 0.18 + 0.82 * y : 0.24 - (0.24 - floor) * y);
    near(tone([2, 3, 5]), (2 * levels[0] + 3 * levels[1] + 5 * levels[2]) / 10);
  }
});

test('all raw prime vectors set the display ranges before growth', () => {
  const colors = [...expected.values()].filter(rgb => sum(rgb) > 0);
  const range = [0, 1, 2].map(c => {
    const shares = colors.map(rgb => rgb[c] / sum(rgb));
    return [Math.min(...shares), Math.max(...shares)];
  });
  assert.deepEqual(field.colorRange, range);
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
      assert.equal(color[0], color[1]);
      assert.equal(color[1], color[2]);
      const ink = luminance(color);
      const contrast = (Math.max(ink, paper) + 0.05) / (Math.min(ink, paper) + 0.05);
      assert.ok(contrast >= 3.5);
    }
  }
  assert.deepEqual(signals, before);
});

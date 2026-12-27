import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkpoints } from '../src/chamber/score/apertures.js';
import { prefixState, treeField } from '../src/colonization/field.js';
import { branchSignals, charcoal, displayColor, white } from '../src/colonization/signals.js';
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

// Independent direct sRGB transfer and piecewise-linear hue wheel. Compare
// the result to the renderer without using its color-space conversions.
const linear = c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
function voteRGB({ color }) {
  if (!color) return [0, 0, 0];
  const { hue, mass } = color;
  if (hue === null) return Array(3).fill(mass / 3);
  const x = 6 * hue;
  const rgb = [Math.abs(x - 3) - 1, 2 - Math.abs(x - 2), 2 - Math.abs(x - 4)]
    .map(c => linear(Math.max(0, Math.min(1, c))));
  return rgb.map(c => mass * c / sum(rgb));
}

test('a prime keeps its pair mass and hue when the budget or spectral scores change', () => {
  const counts = new Map(state.total.map(([p, count]) => [p, Number(count)]));
  const rescored = structuredClone(state);
  for (const frame of rescored.frames)
    for (const observation of frame.weights) observation.weight = '0';
  const adjusted = treeField(rescored).attractors;
  const reference = treeField(state).attractors;
  assert.ok(adjusted.some((target, i) => target.weight !== reference[i].weight));
  const sampled = treeField(state, { samples: 3 * sum([...counts.values()]) + 1 }).attractors;
  assert.notEqual(sampled.length, reference.length);
  const colors = new Map();
  for (const targets of [reference, sampled, adjusted, trace.targets]) {
    const labels = new Set();
    for (const target of targets) {
      const { label, color } = target;
      const m = counts.get(label);
      assert.ok(!('phase' in target));
      assert.equal(color.mass, m * (m - 1) / 2);
      assert.ok(color.hue === null || (Number.isFinite(color.hue) && color.hue >= 0 && color.hue < 1));
      if (colors.has(label)) assert.deepEqual(color, colors.get(label));
      else colors.set(label, color);
      labels.add(label);
    }
    assert.deepEqual(labels, new Set(counts.keys()));
  }
  assert.ok([...colors.values()].some(color => color.mass === 0));
  assert.ok([...colors.values()].some(color => color.mass > 0 && color.hue !== null));
});

test('uncolored and zero-collision votes supply size only, and a null hue splits mass equally', () => {
  const nodes = [-1, 0, 0, 0].map(parent => ({ parent }));
  const votes = [[], [{ weight: 7 }], [{ weight: 11, color: { hue: 0.25, mass: 0 } }],
    [{ weight: 19, color: { hue: null, mass: 6 } }]];
  const result = branchSignals({ nodes, votes });
  assert.deepEqual(result.map(signal => signal.weight), [37, 7, 11, 19]);
  assert.deepEqual(result.map(signal => signal.rgb), [[2, 2, 2], [0, 0, 0], [0, 0, 0], [2, 2, 2]]);
  for (const dark of [false, true])
    assert.equal(displayColor(result[1], dark).getHex(), dark ? white : charcoal);
});

test('reweighting or moving a fixed trace cannot recolor a branch', () => {
  const nodes = [-1, 0, 1, 1].map((parent, i) => ({ parent, position: [0, i, 0] }));
  const votes = [[], [], [
    { weight: 2, position: [0, 1, 0], color: { hue: 0.14, mass: 3 } },
    { weight: 5, position: [3, 2, 0], color: { hue: 0.72, mass: 6 } },
  ], [{ weight: 3, position: [2, 1, 0], color: { hue: 0.14, mass: 10 } }]];
  const before = branchSignals({ nodes, votes });
  const colors = votes[2].map(voteRGB);
  for (let c = 0; c < 3; c++) near(before[2].rgb[c], sum(colors.map(rgb => rgb[c])), 2e-10);
  near(sum(before[0].rgb), 19);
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

test('interior votes add no extra mass or color at a fork or along an unbranched stem', () => {
  const nodes = [-1, 0, 1, 1, 3, 3, -1].map(parent => ({ parent }));
  const red = { color: { hue: 0, mass: 6 }, weight: 2 };
  const green = { color: { hue: 1 / 3, mass: 10 }, weight: 3 };
  const blue = { color: { hue: 2 / 3, mass: 1 }, weight: 5 };
  const votes = [[], [red, green, blue], [red], [blue], [green], [blue], []];
  const result = branchSignals({ nodes, votes });
  assert.equal(result[0].weight, 10);
  assert.equal(result[1].weight, 10);
  assert.equal(result[3].weight, 8);
  for (const [channel, value] of [6, 10, 1].entries()) {
    near(result[0].rgb[channel], value);
    near(result[1].rgb[channel], value);
    near(result[3].rgb[channel], channel === 0 ? 0 : value);
  }
  assert.equal(result[6].weight, 0);
  assert.deepEqual(result[6].rgb, [0, 0, 0]);
  votes[1] = [{ weight: 10000, color: { hue: 0.43, mass: 990 } }];
  votes[3] = [];
  assert.deepEqual(branchSignals({ nodes, votes }), result);
});

test('joints conserve growth weight and linear RGB separately, with every prime represented at a tip', () => {
  const children = trace.nodes.map(() => []);
  const roots = [], tips = [], primes = new Set();
  trace.nodes.forEach(({ parent }, i) => {
    if (parent < 0) roots.push(i);
    else children[parent].push(i);
  });
  assert.equal(signals.length, trace.nodes.length);
  for (const [i, { leaf, rgb, weight }] of signals.entries()) {
    const descendants = children[i];
    assert.equal(leaf, descendants.length === 0);
    if (descendants.length) {
      near(weight, sum(descendants.map(child => signals[child].weight)));
      for (let c = 0; c < 3; c++) near(rgb[c], sum(descendants.map(child => signals[child].rgb[c])));
      continue;
    }
    tips.push(i);
    const votes = trace.votes[i];
    assert.ok(votes.length > 0);
    assert.equal(new Set(votes).size, votes.length);
    for (const vote of votes) primes.add(vote.label);
    near(weight, sum(votes.map(v => v.weight)));
    near(sum(rgb), sum(votes.map(v => v.color.mass)));
    const colors = votes.map(voteRGB);
    // Three.js uses rounded constants in the linear transfer function.
    for (let c = 0; c < 3; c++) near(rgb[c], sum(colors.map(color => color[c])), 2e-10);
  }
  assert.deepEqual(primes, new Set(primesThrough(state.limit)));
  near(sum(roots.map(i => signals[i].weight)), sum(tips.map(i => signals[i].weight)));
  for (let c = 0; c < 3; c++)
    near(sum(roots.map(i => signals[i].rgb[c])), sum(tips.map(i => signals[i].rgb[c])));
});

test('the presentation bounds contrast on both backgrounds without changing the additive data', () => {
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

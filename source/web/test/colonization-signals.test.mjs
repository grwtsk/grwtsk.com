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
function voteRGB({ phase, weight }) {
  const x = 6 * phase;
  const rgb = [Math.abs(x - 3) - 1, 2 - Math.abs(x - 2), 2 - Math.abs(x - 4)]
    .map(c => linear(Math.max(0, Math.min(1, c))));
  return rgb.map(c => weight * c / sum(rgb));
}

test('sector phases stay at the class midpoints when the sample budget changes', () => {
  const total = sum(state.total.map(([, n]) => Number(n)));
  const phases = new Map();
  let start = 0;
  for (const [prime, count] of state.total) {
    phases.set(prime, (start + Number(count) / 2) / total);
    start += Number(count);
  }
  const observed = new Map();
  for (const targets of [trace.targets, treeField(state, { samples: 3 * total + 1 }).attractors]) {
    const labels = new Set();
    for (const { label, phase } of targets) {
      labels.add(label);
      near(phase, phases.get(label), Number.EPSILON);
      if (observed.has(label)) assert.equal(phase, observed.get(label));
      observed.set(label, phase);
    }
    assert.deepEqual(labels, new Set(phases.keys()));
  }
});

test('interior votes add no extra mass or color at a fork or along an unbranched stem', () => {
  const nodes = [-1, 0, 1, 1, 3, 3, -1].map(parent => ({ parent }));
  const red = { phase: 0, weight: 2 };
  const green = { phase: 1 / 3, weight: 3 };
  const blue = { phase: 2 / 3, weight: 5 };
  const votes = [[], [red, green, blue], [red], [blue], [green], [blue], []];
  const result = branchSignals({ nodes, votes });
  assert.equal(result[0].weight, 10);
  assert.equal(result[1].weight, 10);
  assert.equal(result[3].weight, 8);
  for (const [channel, value] of [2, 3, 5].entries()) {
    near(result[0].rgb[channel], value);
    near(result[1].rgb[channel], value);
    near(result[3].rgb[channel], channel === 0 ? 0 : value);
  }
  assert.equal(result[6].weight, 0);
  assert.deepEqual(result[6].rgb, [0, 0, 0]);
  votes[1] = [{ weight: 10000, phase: 0.43 }];
  votes[3] = [];
  assert.deepEqual(branchSignals({ nodes, votes }), result);
});

test('every real joint conserves its children’s linear RGB and mass, with all primes represented at tips', () => {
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
    near(sum(rgb), weight);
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
  const before = structuredClone(signals);
  for (const dark of [false, true]) {
    const background = dark ? charcoal : white;
    const paper = luminance([16, 8, 0].map(shift => linear(((background >> shift) & 255) / 255)));
    for (const signal of signals) {
      const color = displayColor(signal, dark).toArray();
      assert.ok(color.every(channel => channel >= 0 && channel <= 1 + Number.EPSILON));
      const ink = luminance(color);
      const contrast = (Math.max(ink, paper) + 0.05) / (Math.min(ink, paper) + 0.05);
      assert.ok(contrast >= 3.5);
    }
  }
  assert.deepEqual(signals, before);
});

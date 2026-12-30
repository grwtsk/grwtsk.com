import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import packed from '../.generated/bud-responses.js';
import { bankField } from '../src/colonization/field.js';
import { growthTrace } from '../src/colonization/trace.js';
import { branchSignals } from '../src/colonization/signals.js';
import { sharedHeights } from '../src/colonization/zero-light.js';
import { budResponse, budResponses, projectResponses, responsePhase } from '../src/colonization/bud-spectrum.js';
import { createGravity } from '../src/colonization/gravity.js';
import { createSpacetime } from '../src/colonization/spacetime.js';
import { fluidStep, referenceTime } from '../src/colonization/dynamics.js';

const near = (x, y, tolerance = 1e-11) => assert.ok(Math.abs(x - y) <= tolerance, x + ' vs ' + y);

test('only the union of shared terminal zeros enters each local spacing sequence', () => {
  const primes = [[2], [3], [5], [7]];
  const selections = [[0, 1], [0, 1, 2], [1, 3], [0, 2], [0, 1], [1, 3]];
  const offsets = [0];
  for (const s of selections) offsets.push(offsets.at(-1) + s.length);
  const a = { label: 2, partner: 3 }, b = { label: 2, partner: 5 }, c = { label: 3, partner: 7 };
  function read(shift) {
    const rows = sharedHeights({ primes: primes.flat(), counts: [4, 5, 2, 2],
      heights: [18, 20, 21 + shift, 25, 33, 42], offsets, picks: selections.flat() });
    const { bytes, profiles, gaps } = projectResponses(primes, rows, {
      nodes: [{ parent: -1 }, { parent: 0 }, { parent: 1 }, { parent: 1 }, { parent: 1 }], roots: 1,
      votes: [[], [c], [a, b], [c], [b, a, a]],
    });
    assert.equal(profiles, 2);
    assert.equal(gaps, 4);
    return budResponses(primes, Buffer.from(bytes).toString('base64'));
  }
  const one = read(0), changed = read(Math.PI);
  assert.equal(one([a, b]), one([b, a, a]));
  assert.deepEqual(one([a, b]), budResponse([18, 20, 25, 33]));
  // Both contacts contain 20. It contributes exactly once to the source.
  const source = [Math.cos, Math.sin].map(f => Math.fround((f(18) + f(20) + f(25) + f(33)) / 2));
  assert.deepEqual(responsePhase(one([a, b])), source);
  assert.deepEqual(responsePhase(changed([b, a, a])), source);
  assert.notDeepEqual(responsePhase(one([c])), responsePhase(changed([c])));
  assert.deepEqual(one([a, b]), changed([a, b]));
  assert.notDeepEqual(one([c]), changed([c]));
  assert.throws(() => one([a]), /Missing/);
});

test('absolute phase rotates independently of adjacent-pair interference', () => {
  const t = 20, turn = Math.PI * 2;
  const a = budResponse([t, t + turn]), b = budResponse([t + Math.PI / 2, t + Math.PI / 2 + turn]);
  assert.deepEqual(a, b);
  const [re, im] = responsePhase(a), [x, y] = responsePhase(b);
  near(Math.hypot(re, im), Math.SQRT2);
  near(x, -im);
  near(y, re);
  near(Math.hypot(...responsePhase(budResponse([t, t + Math.PI]))), 0);
  assert.equal(responsePhase(new Float32Array([0, 1])), undefined);
});

test('phase controls coherent power while the local unfolded spacing controls arrival', () => {
  const t = 20, turn = Math.PI * 2;
  for (const [phase, power] of [[turn, 2], [Math.PI, 0], [Math.PI / 2, 1]]) {
    const row = budResponse([t, t + phase]);
    assert.equal(row.length - 1, Math.ceil(referenceTime / fluidStep));
    near(row.at(-1), power);
  }
  const equal = budResponse([t, t + turn, t + 2 * turn]);
  const unequal = budResponse([t, t + turn, t + 4 * turn]);
  near(equal.at(-1), 2);
  near(unequal.at(-1), 2);
  assert.notDeepEqual(equal, unequal);
  const heights = [14.8, 15.1, 23.4, 40.3, 81.4];
  const curve = budResponse(heights);
  const unfolded = heights.map(y => y / (2 * Math.PI) * Math.log(y / (2 * Math.PI * Math.E)));
  const mean = (unfolded.at(-1) - unfolded[0]) / (unfolded.length - 1);
  for (const [k, actual] of curve.entries()) {
    let expected = 0;
    for (let j = 1; j < heights.length; j++) {
      if ((unfolded[j] - unfolded[j - 1]) * referenceTime > k * fluidStep * mean) continue;
      const x = Math.cos(heights[j]) + Math.cos(heights[j - 1]);
      const y = Math.sin(heights[j]) + Math.sin(heights[j - 1]);
      expected += (x * x + y * y) / 2;
    }
    near(actual, expected / (heights.length - 1), 1e-7);
  }
  for (const bad of [[], [14], [15, 15], [15, 14], [15, Infinity]])
    assert.throws(() => budResponse(bad), RangeError);
});

test('each moving mass retains its own cloud and delay through overlap, separation and rewind', () => {
  const a = [-0.42, 0.11, 0.19], b = [0.37, 0.04, -0.21];
  const raw = createGravity(8), control = createGravity(8);
  const metric = createSpacetime(raw, [[0, 1], [0, 0, 1.5]]);
  function step(first, second, expected) {
    metric.begin();
    if (first) metric.deposit(...first, 1);
    if (second) metric.deposit(...second, 2);
    raw.solve();
    const direct = raw.potential.slice();
    metric.advance(fluidStep);
    control.begin();
    for (const [p, m] of expected) control.deposit(...p, m);
    control.solve();
    assert.deepEqual(raw.potential, direct);
    near(metric.mass, control.mass);
    for (let i = 0; i < control.potential.length; i++) near(metric.potential[i], control.potential[i]);
  }
  step(a, b, [[a, 1]]);
  step(b, a, [[b, 4]]);
  step(b, b, [[a, 3], [b, 1]]);
  step(a, null, [[a, 1], [b, 3]]);
  step(null, null, []);
});

test('production resolves every bud by contact, with no global response in the live state', () => {
  const state = JSON.parse(readFileSync(new URL('../.generated/colony.json', import.meta.url)));
  assert.equal(state.vortex.zeros.gaps, undefined);
  const trace = growthTrace(bankField(state)), resolve = budResponses(state.primes, packed);
  const rows = branchSignals(trace).flatMap(({ leaf }, i) => leaf ? [resolve(trace.votes[i])] : []);
  assert.equal(rows.length, 1890);
  assert.equal(new Set(rows).size, 1464);
  assert.ok(rows.every(row => responsePhase(row).every(Number.isFinite)));
  assert.ok(rows.every(row => row.at(-1) > 0 && row.at(-1) <= 2));
  assert.ok(rows.some(row => row.at(-1) > 1) && rows.some(row => row.at(-1) < 1));
});

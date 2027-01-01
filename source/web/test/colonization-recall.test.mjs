import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { budResponse, budResponses, responsePhase } from '../src/colonization/bud-spectrum.js';
import { fluidStep, referenceDiameter, referenceTime } from '../src/colonization/dynamics.js';
import { treeField } from '../src/colonization/field.js';
import { primeMemory } from '../src/colonization/memory.js';
import { createRecall } from '../src/colonization/recall.js';
import { growthTrace } from '../src/colonization/trace.js';
import { lightRows } from '../src/colonization/zero-light.js';
import local from '../.generated/bud-responses.js';
import { light } from '../.generated/zero-light.js';

const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-10, `${x} vs ${y}`);
const visible = (...nodes) => nodes.map(node => ({ node }));
const contact = (label, partner, source, weight = 1) => ({
  label, partner, weight, field: { source }, color: [1728, 0, 0],
});
const link = contact(2, 3, [1, 0]);
const trace = {
  roots: 1, weightUnit: 1,
  targets: [link, contact(3, 2, [1, 0]), contact(5, 2, [1, 0])],
  nodes: [-1, 0, 1, 1, 1, 1, 1].map(parent => ({ parent })),
  votes: [[], [link], [link], [contact(3, 2, [1, 0])], [contact(3, 2, [-1, 0])],
    [contact(3, 2, [0, 1])], [contact(5, 2, [1, 0])]],
};

test('a gesture creates an immediate signed field, including offscreen tips, and only predicts eligible buds', () => {
  const recall = createRecall(trace);
  const at = recall.at;
  assert.equal(recall.advance(0, visible(2, 3)), undefined);
  assert.equal(at(3), 0);
  assert.equal(recall.observe(1, 0), false, 'branch joints cannot supply evidence');
  assert.equal(recall.observe(2, 0), true);
  assert.equal(at(3), 1);
  assert.equal(at(4), -1);
  assert.equal(at(5), 0);
  assert.equal(at(6), 0, 'no direct link from 2 to 5');
  assert.equal(recall.advance(0, visible(1, 4, 6)), undefined);
  const other = recall.advance(0, visible(5));
  assert.equal(other.node, 5);
  const best = recall.advance(0, visible(5, 4, 3));
  assert.equal(best.node, 3);
  recall.stop();
  assert.equal(recall.running, false);
  assert.equal(recall.pressure, undefined);
  assert.equal(at(3), 0);
});

test('reversing the shared phase reverses the winning bud without changing its graph support', () => {
  const reverse = { ...trace, targets: [contact(2, 3, [-1, 0]), ...trace.targets.slice(1)] };
  const recall = createRecall(reverse);
  recall.observe(2, 0);
  assert.equal(recall.at(3), -1);
  assert.equal(recall.at(4), 1);
  assert.equal(recall.advance(0, visible(3, 4)).node, 4);
  const skewed = { ...trace, targets: [link, contact(2, 5, [1, 0], 3), ...trace.targets.slice(1)] };
  const weighted = createRecall(skewed);
  weighted.observe(2, 0);
  close(weighted.at(3), 2 * Math.sqrt(0.25) / 1.25);
  close(weighted.at(6), 2 * Math.sqrt(0.75) / 1.75);
  assert.equal(weighted.advance(0, visible(3, 6)).node, 6);
});

test('two collision paths to one prime sum before detection and can cancel exactly', () => {
  const votes = trace.votes.slice();
  votes[2] = [link, contact(5, 2, [1, 0])];
  for (const direction of [1, -1]) {
    const targets = [link, contact(3, 2, [1, 0]), contact(5, 3, [direction, 0])];
    const recall = createRecall({ ...trace, votes, targets });
    assert.ok(recall.observe(2, 0));
    const note = recall.advance(0, visible(3, 4, 5));
    if (direction === 1) {
      assert.equal(recall.at(3), 1);
      assert.equal(note.node, 3);
    } else {
      assert.equal(recall.at(3), 0);
      assert.equal(note, undefined);
    }
  }
});

test('the local gap response at the predicted tempo preserves complex interference', () => {
  const turn = 2 * Math.PI;
  const uniform = budResponse([20, 20 + turn, 20 + 2 * turn]);
  const uneven = budResponse([20, 20 + turn, 20 + 8 * turn]);
  const medium = { rate: 1 };
  const recall = createRecall(trace, votes => votes === trace.votes[4] ? uneven : uniform, { medium: () => medium });
  recall.observe(2, 0);
  function reference(curve) {
    const [x, y] = responsePhase(curve);
    let real = 0, imag = 0;
    for (let i = 1; i < curve.length; i++) {
      const phase = -turn * i * fluidStep / medium.rate;
      const power = curve[i] - curve[i - 1];
      real += power * (x * Math.cos(phase) - y * Math.sin(phase));
      imag += power * (x * Math.sin(phase) + y * Math.cos(phase));
    }
    return [real, imag];
  }
  for (const rate of [1, 0.5, 2]) {
    medium.rate = rate;
    recall.advance(0, []);
    const [a, b] = reference(uniform), [c, d] = reference(uneven);
    close(recall.at(3), 1);
    close(recall.at(4), 2 * (a * c + b * d) / (a * a + b * b + c * c + d * d));
    assert.ok(recall.at(4) < recall.at(3));
  }
});

test('the same viscous and slip exposure sets recall and pressure at all frame rates', () => {
  const seconds = 0.5;
  const surviving = Math.exp(-seconds / (referenceTime * 12 ** 2) - seconds / 12);
  const contrast = 2 * Math.sqrt(surviving) / (1 + surviving);
  for (const steps of [1, 30, 60]) {
    const recall = createRecall(trace, undefined, { medium: () => ({ slip: referenceDiameter }) });
    recall.observe(2, 0);
    for (let i = 1; i <= steps; i++) recall.advance(seconds * i / steps, visible(3, 4));
    close(recall.at(3), contrast);
    close(recall.at(4), -contrast);
    const note = recall.pressure;
    close(note.phase, 0.5);
    close(note.strength, surviving * (1 + contrast) / 2);
    recall.advance(1e6, visible(3, 4));
    assert.equal(recall.at(3), 0);
    assert.equal(recall.pressure, undefined);
  }
});

test('observations alone train and enter memory, never playback, activity or acknowledgements', () => {
  const memory = primeMemory(trace.targets, 1);
  const calls = [];
  const store = {
    open() { calls.push('open'); return memory; },
    checkpoint() { calls.push('save'); }, close() { calls.push('close'); },
  };
  for (const method of ['observe', 'enter']) {
    const original = memory[method];
    memory[method] = (...args) => { calls.push(method); return original(...args); };
  }
  const recall = createRecall(trace, undefined, { store });
  const dots = visible(2, 3, 4, 5, 6);
  recall.advance(0, dots);
  assert.deepEqual(calls, []);
  recall.observe(2, 1);
  for (let i = 2; i <= 6; i++) {
    const cue = recall.advance(i, dots, () => 0.5);
    assert.equal(cue.due, true);
    assert.equal(cue.label, 3);
    assert.equal(recall.acknowledge(i), true);
    assert.equal(recall.acknowledge(i), false);
    assert.equal(recall.pressure, undefined);
    assert.equal(recall.advance(i, dots).phase, 0);
  }
  assert.deepEqual(calls, ['open', 'observe', 'enter']);
  assert.deepEqual(memory.snapshot().edges, []);
  recall.advance(7, dots);
  recall.observe(3, 7);
  assert.equal(recall.acknowledge(7), false, 'a new input supersedes the previous declaration');
  const [edge] = memory.snapshot().edges;
  assert.deepEqual(edge.slice(0, 2), [2, 3]);
  close(edge[3] / edge[2], 6);
  recall.stop();
  recall.stop();
  assert.deepEqual(calls, ['open', 'observe', 'enter', 'observe', 'enter', 'save', 'close']);
});

test('production contacts generate both signs with bounded recall and no visible notes required', () => {
  const state = JSON.parse(readFileSync(new URL('../.generated/colony.json', import.meta.url), 'utf8'));
  state.light = lightRows(state.primes, light);
  const history = growthTrace(treeField(state));
  const recall = createRecall(history, budResponses(state.primes, local));
  const parents = new Set(history.nodes.map(node => node.parent));
  const buds = history.nodes.map((_, i) => i).filter(i => !parents.has(i));
  assert.equal(recall.observe(buds[0], 0), true);
  assert.equal(recall.advance(0.2, []), undefined);
  const values = buds.map(recall.at);
  assert.ok(values.every(x => x >= -1 && x <= 1));
  assert.ok(Math.min(...values) < 0 && Math.max(...values) > 0);
  const pulse = recall.advance(1, visible(...buds));
  close(pulse.phase, 0.8);
  assert.ok(pulse.strength > 0 && pulse.strength <= 1);
  const forecast = recall.advance(1.2, visible(...buds));
  assert.ok(forecast.due);
});

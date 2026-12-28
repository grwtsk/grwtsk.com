import assert from 'node:assert/strict';
import test from 'node:test';
import { primeShares, primeMemory } from '../src/colonization/memory.js';
import { primePredictor } from '../src/colonization/predictor.js';
import { rotationFlow } from '../src/colonization/flow.js';

const chord = p => new Map([[p, 1]]);
const targets = [[2, 3, 6], [2, 5, 4], [3, 5, 1], [5, 2, 1]].map(
  ([label, partner, weight]) => ({ label, partner, weight }));
const trace = {
  nodes: [{ parent: -1, position: [0, 0, 0] }, { parent: 0, position: [0.2, 0, 0] },
    { parent: 0, position: [0, 0.2, 0] }, { parent: 0, position: [0, 0, 0.2] }],
  roots: 1, weightUnit: 1, targets, limbs: [{}, {}, {}],
  votes: [[], ...[2, 3, 5].map(label => [{ label, weight: 1 }])],
};
const visible = [1, 2, 3].map(node => ({ node }));
const still = () => 0;

test('the collision prior and learned gestures keep prime identities even on the same key', () => {
  const mixed = primeShares([{ label: 13, weight: 2 }, { label: 13 }, { label: 101 }]);
  assert.deepEqual(mixed, new Map([[13, 0.75], [101, 0.25]]));
  const memory = primeMemory(targets);
  const initial = memory.predict(chord(2));
  assert.equal(initial.get(3).mass, 0.6);
  assert.equal(initial.get(5).mass, 0.4);
  memory.observe(chord(2), 0);
  memory.observe(mixed, 0.75);
  const after = memory.predict(chord(2));
  assert.equal(after.get(13).mass, 0.75);
  assert.equal(after.get(101).mass, 0.25);
  assert.equal(after.get(13).interval, 0.75);
});

test('a repeated two-bud motif chooses its own continuation and rhythm', () => {
  const memory = primeMemory([]);
  for (const [label, t] of [[2, 0], [3, 1], [5, 1.5], [7, 2], [3, 3], [11, 5]])
    memory.observe(chord(label), t);
  const fast = memory.predict(chord(3), chord(2));
  const slow = memory.predict(chord(3), chord(7));
  assert.ok(fast.get(5).mass > fast.get(11).mass);
  assert.ok(slow.get(11).mass > slow.get(5).mass);
  assert.equal(fast.get(5).interval, 0.5);
  assert.equal(slow.get(11).interval, 2);
  memory.breakPhrase();
  memory.observe(chord(17), 5.5);
  assert.ok(!memory.predict(chord(11)).has(17));
  memory.observe(chord(19), 300);
  assert.ok(!memory.predict(chord(17)).has(19));
  for (let i = 0; i < 65; i++) memory.observe(chord(23), 300 + i / 100);
  assert.equal(memory.predict(chord(23)).get(23).interval, 0.25);
  assert.ok(!memory.predict(chord(3)).has(5), 'oldest transitions must expire');
});

test('motion changes both the winning prime and the predicted time, limited to visible buds', () => {
  const loop = primePredictor(trace);
  assert.equal(loop.advance(0, visible, still), undefined);
  loop.observe(1, 3);
  const initial = loop.advance(3.1, visible, still);
  assert.equal(initial.label, 3);
  assert.equal(initial.interval, 1);
  const moving = loop.advance(3.2, visible, node => node === 3 ? 0.9 : 0);
  assert.equal(moving.label, 5);
  assert.ok(moving.interval < initial.interval);
  assert.equal(loop.advance(3.3, visible.slice(2), still).node, 3);
  assert.equal(loop.advance(3.4, [], still), undefined);
  assert.equal(loop.pressure, undefined);
});

test('anticipation moves the tether, its activity feeds back into onset, and replies keep going', () => {
  const loop = primePredictor(trace), flow = rotationFlow(trace, { cells: 8 });
  loop.observe(1, 0);
  const played = [];
  for (let tick = 1; tick <= 180; tick++) {
    const now = tick / 60;
    flow.advance(1 / 60, [0, 0, 0], undefined, undefined, loop.pressure);
    const next = loop.advance(now, visible, flow.activity);
    assert.ok(next.strength >= 0 && next.strength <= 1);
    if (next.due) {
      played.push([now, next.label]);
      loop.reply(now);
    }
  }
  assert.ok(played[0][0] < 1, 'the pressure should advance the initially one-second onset');
  assert.deepEqual(played.map(([, label]) => label), [3, 5, 2]);
  loop.stop();
  assert.equal(loop.running, false);
  assert.equal(loop.pressure, undefined);
  assert.equal(loop.advance(5, visible, still), undefined);
});

test('manual input supersedes a due reply, and generated notes never train the human pattern', () => {
  const loop = primePredictor(trace);
  loop.observe(1, 0);
  for (let t = 1; t <= 20; t++) {
    const next = loop.advance(t, visible, still);
    assert.equal(next.due, true);
    loop.reply(t);
    assert.equal(loop.advance(t, visible, still).due, false);
  }
  loop.stop();
  loop.observe(1, 21);
  assert.equal(loop.advance(100, visible, still).label, 3);
  loop.observe(3, 100);
  loop.reply(100);
  assert.equal(loop.advance(100, visible, still).due, false);
  assert.equal(loop.advance(100, visible, still).label, 2);
  // Deliberately teach the less likely 2 -> 5 while it is still early.
  loop.observe(1, 100.5);
  loop.observe(3, 101);
  loop.observe(1, 101.5);
  const next = loop.advance(102, visible, still);
  assert.equal(next.label, 5);
  assert.equal(next.interval, 0.5);
  assert.equal(next.due, true);
  const fresh = primePredictor(trace);
  fresh.observe(1, 102);
  assert.equal(fresh.advance(102, visible, still).label, 3);
});

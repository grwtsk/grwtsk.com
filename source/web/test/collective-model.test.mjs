import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openCollective } from '../collective.mjs';
import { collectivePlayer } from '../src/colonization/collective.js';
import { primeMemory, primeShares } from '../src/colonization/memory.js';
import { primePredictor } from '../src/colonization/predictor.js';
import { referenceDiameter, referenceTime } from '../src/colonization/dynamics.js';

const unit = 1e6;
const targets = [[2, 3, 1.2], [2, 5, 0.8], [3, 5, 1], [5, 2, 1]].map(
  ([label, partner, weight]) => ({ label, partner, weight: weight * unit, color: [1728 * unit, 0, 0] }));
const trace = {
  roots: 1, nodes: [-1, 0, 0, 0].map(parent => ({ parent })), targets, weightUnit: unit,
  votes: [[], [{ label: 2 }], [{ label: 3 }], [{ label: 5, weight: 3 }, { label: 3 }]],
};
const chord = n => primeShares(trace.votes[n]);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-10, a + ' differs from ' + b);
const motion = (seconds, slip) => ({ seconds, slip, path: slip * seconds / referenceDiameter, release: 0.21 });
function pair(before, note, gap, slip, previous) {
  const m = motion(gap, slip);
  const train = { gap, path: m.path, id: randomUUID() };
  if (previous) Object.assign(train, {
    via: previous.before, priorGap: previous.train.gap, priorPath: previous.train.path,
  });
  return { before, note, train, motion: m };
}

function setup(t) {
  let wall = 1700000000000;
  const model = openCollective(':memory:', { trace, now: () => wall });
  t.after(model.close);
  return { exchange: model.exchange, elapse(seconds) { wall += seconds * 1000; } };
}

test('one visitor changes the actual next prime and interval for an independent player', async t => {
  const { exchange, elapse } = setup(t);
  const medium = () => ({ slip: 0, releaseTime: () => referenceTime });
  function visitor() {
    const win = {
      crypto: { randomUUID },
      async fetch(url, options) {
        const result = exchange(JSON.parse(options.body));
        return { ok: true, json: async () => result };
      },
    };
    return primePredictor(trace, medium, undefined, collectivePlayer(win, medium));
  }
  const visible = [{ node: 2 }, { node: 3 }];
  const first = visitor(), second = visitor();
  first.observe(1, 0);
  elapse(0.5);
  first.observe(3, 0.5);
  second.observe(1, 0);
  const offline = second.advance(0, visible, () => 0);
  assert.equal(offline.label, 3);
  assert.equal(offline.interval, 1);
  await new Promise(resolve => setImmediate(resolve));
  const shared = second.advance(0, visible, () => 0);
  assert.equal(shared.label, 5);
  assert.ok(shared.interval > 0.5 && shared.interval < 1);
});

test('shared chord votes, context and timing match one local player under the same flow', t => {
  const { exchange, elapse } = setup(t);
  const local = primeMemory(targets, unit);
  const remote = primeMemory(targets, unit);
  let now = 0, source = 1, previous;
  local.observe(chord(source), now);
  for (const [note, gap, slip] of [[2, 0.5, 0.03], [3, 0.75, 0.11], [1, 1.5, 0.04], [2, 1, 0.09]]) {
    const request = pair(source, note, gap, slip, previous);
    elapse(gap);
    const context = local.observe(chord(note), now += gap, { slip });
    const result = exchange(request);
    const snapshot = local.snapshot();
    for (const i of [0, 1]) near(result.tempo[i], snapshot.tempo[i]);
    const shared = remote.projection(result, remote.clock);
    const estimates = remote.predict(chord(note), context, shared);
    const expected = local.predict(chord(note), context);
    assert.equal(estimates.size, expected.size);
    for (const [q, e] of expected) {
      near(estimates.get(q).mass, e.mass);
      near(estimates.get(q).interval, e.interval);
    }
    previous = request;
    source = note;
  }
  const plain = exchange({ note: 2 });
  const motif = exchange({ note: 2, before: 1 });
  assert.ok(motif.edges.find(e => e[1] === 5)[2] > plain.edges.find(e => e[1] === 5)[2]);
  assert.deepEqual(exchange({ note: -3 }), plain, 'a predicted prime can read the same source row');
  assert.equal(remote.snapshot().edges.length, 0, 'reading shared predictions never becomes local training');
});

test('overlapping clients advance each second once and only train their own pairs', t => {
  const { exchange, elapse } = setup(t);
  elapse(0.5);
  exchange(pair(1, 2, 0.5, 0));
  const initial = exchange({ note: 1 });
  elapse(1);
  exchange({ note: 0, motion: motion(1, 0.05) });
  elapse(0.5);
  exchange({ note: -5, motion: motion(1, 0.1) });
  const after = exchange({ note: 1 });
  const d = 12 * Math.cbrt(1.2);
  const ratio = Math.exp(-1.5 / (referenceTime * d * d) - (0.05 + 0.5 * 0.1) / (referenceDiameter * d));
  near(after.edges[0][2], initial.edges[0][2] * ratio);
  near(after.edges[0][3], initial.edges[0][3] * ratio);
  assert.deepEqual(exchange({ note: 2 }).edges, []);
  exchange(pair(1, 3, 1, 0));
  const rows = exchange({ note: 1 }).edges;
  assert.equal(rows.length, 2);
  assert.ok(rows.find(e => e[1] === 3)[2] > after.edges[0][2]);
  assert.ok(rows.find(e => e[1] === 5)[2] > 0);
  assert.deepEqual(exchange({ note: 2 }).edges, [], 'two visitors cannot create a cross-phrase edge');
});

test('SQLite preserves aggregates and retry receipts across restarts, with unforced decay overnight', t => {
  const directory = mkdtempSync(join(tmpdir(), 'collective-'));
  const file = join(directory, 'model.sqlite');
  let wall = 1700000000000;
  const open = () => openCollective(file, { trace, now: () => wall });
  let store = open();
  t.after(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const vote = pair(1, 2, 0.75, 0.18);
  wall += 750;
  store.exchange(vote);
  const initial = store.exchange({ note: 1 });
  store.close();
  store = open();
  store.exchange(vote);
  assert.deepEqual(store.exchange({ note: 1 }), initial);
  const seconds = 86400;
  wall += seconds * 1000;
  const later = store.exchange({ note: 1 });
  const { slip, release } = vote.motion;
  const travel = slip * release * (1 - Math.exp(-seconds / release)) / referenceDiameter;
  const factor = d => Math.exp(-seconds / (referenceTime * d * d) - travel / d);
  for (const i of [0, 1]) {
    near(later.tempo[i] / initial.tempo[i], factor(1200));
    near(later.edges[0][i + 2] / initial.edges[0][i + 2], factor(1200 * Math.cbrt(1.2)));
  }
  assert.deepEqual(store.exchange({ note: 1 }), later, 'repeat reads have no training or clock side effect');
});

test('invalid reports cannot manufacture weights, train replies or consume a receipt', t => {
  const { exchange } = setup(t);
  const valid = pair(1, 2, 0.5, 0);
  for (const data of [
    null, {}, { note: 0 }, { note: 4 }, { note: -4 }, { note: 1, edges: [] },
    { ...valid, note: -2 }, { ...valid, before: -5 }, { ...valid, motion: undefined },
    ...[{ id: 'x' }, { gap: -1 }, { path: Infinity }, { via: 0 }, { via: 3 }, { mass: 42 }, { priorGap: 1 }]
      .map(fields => ({ ...valid, train: { ...valid.train, ...fields } })),
    ...[{ seconds: 7200 }, { path: -1 }, { release: 0 }, { slip: NaN }, { viscosity: 1 }]
      .map(fields => ({ ...valid, motion: { ...valid.motion, ...fields } })),
  ]) assert.throws(() => exchange(data), RangeError);
  assert.deepEqual(exchange({ note: 1 }), { edges: [], tempo: [0, 0] });
  exchange(valid);
  const once = exchange({ note: 1 });
  assert.equal(once.edges.length, 1);
  exchange(valid);
  assert.deepEqual(exchange({ note: 1 }), once);
});

test('late replies, loss of connectivity and new phrases cannot replace or replay training', async () => {
  const pending = [];
  const win = {
    crypto: { randomUUID },
    performance: { now: () => 1000 },
    fetch(url, options) {
      assert.equal(url, '/api/memory');
      assert.equal(options.credentials, 'omit');
      return new Promise(resolve => pending.push({ input: JSON.parse(options.body), resolve }));
    },
  };
  const medium = () => ({ slip: 0, releaseTime: () => 0.1 });
  const player = collectivePlayer(win, medium);
  const loop = primePredictor(trace, medium, undefined, player);
  const response = mass => ({ ok: true, json: async () => ({ tempo: [mass, mass], edges: [] }) });
  const tick = () => new Promise(resolve => setImmediate(resolve));
  loop.observe(1, 0);
  loop.observe(2, 0.25);
  pending[1].resolve(response(2));
  await tick();
  pending[0].resolve(response(1));
  await tick();
  assert.equal(player.shared.beat.mass, 2);
  loop.observe(1, 0.75);
  assert.equal(pending[2].input.train.via, 1);
  loop.stop();
  pending[2].resolve(response(3));
  await tick();
  assert.equal(player.shared, undefined);
  assert.equal(pending[3].input.note, 0);
  loop.observe(1, 5);
  assert.deepEqual(pending[4].input, { note: 1 });
  pending[4].resolve({ ok: false });
  await tick();
  assert.ok(loop.advance(6, [{ node: 2 }, { node: 3 }], () => 0).due);
  loop.reply(6);
  assert.ok(pending[5].input.note < 0);
  loop.observe(3, 7);
  assert.equal(pending[6].input.before, 1);
  assert.equal(pending[6].input.train.gap, 2);
  assert.equal(pending[6].input.train.via, undefined);
  assert.equal(pending.filter(entry => entry.input.train).length, 3);
});

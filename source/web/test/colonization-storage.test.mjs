import assert from 'node:assert/strict';
import test from 'node:test';
import { primeMemory } from '../src/colonization/memory.js';
import { primePredictor } from '../src/colonization/predictor.js';
import { memoryStore } from '../src/colonization/storage.js';
import { referenceDiameter, referenceTime, referenceViscosity } from '../src/colonization/dynamics.js';

const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-10, x + ' differs from ' + y);
const key = 'colonization.memory.v1';
const day = 86400, start = 1700000000000;
const chord = p => new Map([[p, 1]]);
const unit = 1e6;
const targets = [[2, 3, 1.2], [2, 5, 0.8], [3, 5, 1], [5, 2, 1]].map(
  ([label, partner, w]) => ({ label, partner, weight: w * unit, color: [1728 * unit, 0, 0] }));
const trace = { targets, weightUnit: unit, votes: [2, 3, 5].map(label => [{ label }]) };
const visible = trace.votes.map((_, node) => ({ node }));
const still = () => 0;

function learn(fluid) {
  const memory = primeMemory(targets, unit);
  memory.observe(chord(5), 0);
  memory.observe(chord(2), 0.5);
  memory.observe(new Map([[3, 0.5], [5, 0.5]]), 1.25);
  memory.enter(chord(5));
  memory.advance(2);
  return JSON.parse(JSON.stringify(memory.snapshot(fluid, start)));
}

test('away time uses full collision volumes and the exact unforced slip integral', () => {
  const slip = 0.48, release = 0.21;
  for (const rate of [1, 2]) for (const seconds of [0.12, day, 7 * day]) {
    const fluid = { viscosity: rate * referenceViscosity, slip, releaseTime: () => release };
    const saved = learn(fluid);
    const memory = primeMemory(targets, unit, saved, start + seconds * 1000);
    const row = memory.predict(chord(2), chord(5));
    assert.equal(row.get(5).recent, 0);
    const after = memory.snapshot();
    function factor(support) {
      const d = Math.cbrt(1728 * unit * support);
      const path = slip * release * (1 - Math.exp(-seconds / release));
      return Math.exp(-seconds * rate / (referenceTime * d * d) - path / (referenceDiameter * d));
    }
    for (let i = 0; i < 2; i++) near(after.tempo[i] / saved.tempo[i], factor(1));
    for (const [p, q, mass, moment, via] of after.edges) {
      if (p !== 2) continue;
      const old = saved.edges.find(e => e[0] === p && e[1] === q);
      const f = factor(q === 3 ? 1.2 : 0.8);
      near(mass / old[2], f);
      near(moment / old[3], f);
      near(via[0][1] / old[4][0][1], f);
      near(via[0][2] / via[0][1], 0.75);
      near(row.get(q).mass, (q === 3 ? 0.6 : 0.4) + mass + via[0][1]);
    }
    assert.ok(factor(1.2) > factor(0.8));
  }
});

test('clock changes never amplify memory, repeated visits count elapsed time once and old evidence fades', () => {
  const saved = learn();
  const at = (data, seconds) => primeMemory(targets, unit, data, start + seconds * 1000)
    .snapshot({}, start + seconds * 1000);
  const split = at(at(saved, day), day * 2), once = at(saved, day * 2);
  near(split.tempo[0], once.tempo[0]);
  near(split.edges[0][2], once.edges[0][2]);
  assert.deepEqual(at(saved, -60).edges, saved.edges);
  assert.deepEqual(at(saved, 10000 * day).edges, []);
});

// Independent page and wall clocks. A new document starts at zero.
function visit(db = new Map(), wall = start) {
  let now = 0, task;
  const win = {
    Date: { now: () => wall + now * 1000 },
    performance: { now: () => now * 1000 },
    setTimeout(fn) { task = fn; return 1; },
    clearTimeout() { task = undefined; },
    localStorage: {
      getItem: name => db.get(name) ?? null,
      setItem: (name, value) => db.set(name, value),
    },
  };
  const medium = () => ({ viscosity: referenceViscosity, slip: 0 });
  const predictor = primePredictor(trace, medium, memoryStore(win, trace, medium));
  return {
    win, predictor,
    tick() { const f = task; task = undefined; f?.(); },
    play(node, t) {
      predictor.observe(node, now = t);
      return predictor.advance(now, visible, still);
    },
  };
}

test('a new document predicts the learned choice after a day without playing or bridging the gap', () => {
  const db = new Map(), a = visit(db);
  assert.equal(a.play(0, 0).label, 3);
  a.play(2, 0.5);
  a.tick();
  const early = JSON.parse(db.get(key));
  assert.equal(early.edges.length, 1);
  a.predictor.advance(1.5, visible, still);
  a.predictor.reply(1.5);
  a.predictor.stop();
  const saved = JSON.parse(db.get(key));
  assert.deepEqual(Object.keys(saved).sort(), ['edges', 'release', 'savedAt', 'slip', 'tempo', 'unit', 'viscosity']);
  assert.equal(saved.edges.length, 1, 'automatic notes never train the persisted model');
  assert.ok(saved.edges[0][2] < early.edges[0][2]);
  const b = visit(db, saved.savedAt + day * 1000);
  assert.equal(b.predictor.running, false);
  assert.equal(b.predictor.advance(200, visible, still), undefined);
  const next = b.play(0, 200);
  assert.equal(next.label, 5);
  assert.ok(next.interval > 0.5 && next.interval < 1);
  b.predictor.stop();
  const restored = JSON.parse(db.get(key));
  assert.equal(restored.edges.length, 1);
  near(restored.tempo[1] / restored.tempo[0], 0.5);
  near(restored.edges[0][2] / saved.edges[0][2],
    Math.exp(-(day + 200) / (referenceTime * 1200 ** 2 * 0.8 ** (2 / 3))));
});

test('pagehide flushes pending input once, a later tab can teach, and clearing site data resets it', () => {
  const db = new Map(), a = visit(db);
  a.play(0, 0);
  a.play(2, 0.5);
  a.predictor.stop();
  const saved = db.get(key);
  assert.ok(saved);
  const b = visit(db, start + 1000);
  b.play(2, 0);
  b.play(1, 0.5);
  b.predictor.stop();
  const newer = db.get(key);
  assert.notEqual(newer, saved);
  a.tick();
  a.predictor.stop();
  assert.equal(db.get(key), newer);
  a.play(0, 5);
  db.clear();
  a.predictor.stop();
  assert.equal(db.size, 0);
  assert.equal(a.play(0, 6).label, 3);
});

test('denied storage and quota failure preserve in-page recall', () => {
  for (const block of ['access', 'write']) {
    const a = visit();
    function reject() { throw new Error('storage blocked'); }
    if (block === 'access') Object.defineProperty(a.win, 'localStorage', { get: reject });
    else a.win.localStorage.setItem = reject;
    a.play(0, 0);
    a.play(2, 0.5);
    a.tick();
    a.predictor.stop();
    assert.equal(a.play(0, 1000).label, 5);
  }
});

test('bad snapshots cannot inject a partial pattern or block later learning', () => {
  const saved = learn();
  for (const data of ['{', { ...saved, unit: unit + 1 }, { ...saved, savedAt: null },
    { ...saved, tempo: [-1, 5] }, { ...saved, edges: [[2, 5, 20, 10, []], [2, 7, 30, 5, []]] },
    { ...saved, edges: [[2, 5, 20, 10, [[3, null, 0]]]] }]) {
    const db = new Map([[key, typeof data === 'string' ? data : JSON.stringify(data)]]);
    const a = visit(db);
    assert.equal(a.play(0, 0).label, 3);
    a.play(2, 0.5);
    a.predictor.stop();
    assert.equal(JSON.parse(db.get(key)).edges.length, 1);
  }
});

test('a v1-only browser carries source moments forward once and leaves the previous snapshot intact', () => {
  const old = { ...learn(), unit: 9151048.199885942 };
  const raw = JSON.stringify(old), db = new Map([[key, raw]]);
  const next = 'colonization.memory.v4';
  const { win } = visit(db, start + 1000);
  const store = memoryStore(win, { ...trace, buds: new Map() }, () => ({}));
  store.close(store.open());
  const migrated = JSON.parse(db.get(next));
  assert.equal(migrated.unit, unit);
  assert.equal(migrated.edges.length, old.edges.length);
  assert.ok(migrated.tempo[0] > 0 && migrated.tempo[0] < old.tempo[0]);
  assert.equal(db.get(key), raw);
  store.close(store.open());
  assert.deepEqual(JSON.parse(db.get(next)), migrated);
});

test('v2 takes priority over v1 and removed primes leave no phantom edges or contexts', () => {
  const prev = 'colonization.memory.v2', next = 'colonization.memory.v4';
  const saved = { ...learn(), unit: 1462764.0271599658 };
  const old = JSON.stringify({ ...saved, unit: 9151048.199885942 });
  for (const supported of [true, false]) {
    saved.edges = [[2, 997, 2, 1, []], [997, 3, 2, 1, []]];
    if (supported) saved.edges.push([2, 3, 2, 1, [[5, 1, 0.5], [997, 1, 0.5]]]);
    const raw = JSON.stringify(saved);
    const db = new Map([[key, old], [prev, raw]]);
    const { win } = visit(db);
    const store = memoryStore(win, { ...trace, buds: new Map() }, () => ({}));
    store.close(store.open());
    const data = JSON.parse(db.get(next));
    assert.deepEqual(data.edges, supported ? [[2, 3, 2, 1, [[5, 1, 0.5]]]] : []);
    assert.deepEqual(data.tempo, saved.tempo);
    assert.equal(data.unit, unit);
    assert.equal(db.get(prev), raw);
    assert.equal(db.get(key), old);
  }
});

test('v4 restricts v3 before reading older browsers and never imports twice', () => {
  const v2 = 'colonization.memory.v2', v3 = 'colonization.memory.v3', v4 = 'colonization.memory.v4';
  const earlier = JSON.stringify({ ...learn(), unit: 1462764.0271599658 });
  const saved = { ...learn(), unit: 4645248.693079365,
    edges: [[2, 3, 4, 2, [[5, 1, 0.5], [701, 2, 1]]], [701, 2, 4, 2, []], [5, 701, 1, 0.5, []]] };
  const raw = JSON.stringify(saved), db = new Map([[v2, earlier], [v3, raw]]);
  const { win } = visit(db);
  const store = memoryStore(win, { ...trace, buds: new Map() }, () => ({}));
  store.close(store.open());
  const data = JSON.parse(db.get(v4));
  assert.deepEqual(data.edges, [[2, 3, 4, 2, [[5, 1, 0.5]]]]);
  assert.deepEqual(data.tempo, saved.tempo);
  assert.equal(data.unit, unit);
  assert.equal(db.get(v3), raw);
  assert.equal(db.get(v2), earlier);
  db.set(v3, earlier);
  store.close(store.open());
  assert.deepEqual(JSON.parse(db.get(v4)), data);
  db.delete(v4);
  assert.deepEqual(store.open().snapshot().edges, [], 'a corrupt v3 never revives v2');
});

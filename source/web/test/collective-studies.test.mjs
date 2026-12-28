import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openCollective } from '../collective.mjs';
import { encodeStudies, summarize } from '../scripts/prepare-studies.mjs';
import { decodeStudies, keyShares } from '../studies.mjs';
import { referenceTime } from '../src/colonization/dynamics.js';
import { primeMemory } from '../src/colonization/memory.js';

const unit = 1e6;
const trace = {
  roots: 1, nodes: [-1, 0, 0, 0].map(parent => ({ parent })), weightUnit: unit,
  votes: [[], [{ label: 2 }], [{ label: 3 }], [{ label: 5 }]],
  targets: [[2, 3], [3, 5], [5, 2]].map(([label, partner]) =>
    ({ label, partner, weight: unit, color: [1728 * unit, 0, 0] })),
};
const onset = (seconds, ...keys) => ({ seconds, velocities: new Map(keys.map(k => [k, 90])) });
const first = summarize([onset(0, 23), onset(0.5, 24), onset(0.575, 26)]);
const second = summarize([onset(0, 24), onset(1.5, 23)]);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-10, a + ' differs from ' + b);
const decay = seconds => Math.exp(-seconds / (referenceTime * 144));
const byTarget = (result, q) => result.edges.find(row => row[1] === q);

test('one vote per chord, weighted gaps per key and no file boundary transition', () => {
  const mixed = summarize([onset(0, 23), { seconds: 0.2, velocities: new Map([[24, 40], [26, 120]]) },
    onset(1, 23), onset(1.6, 24)]);
  const pairs = mixed.entries.filter(e => e[1] === -1 && e[0] === 23);
  assert.deepEqual(pairs, [[23, -1, 24, 1.25, 0.52, 0], [23, -1, 26, 0.75, 0.2, 0]]);
  const batch = decodeStudies(encodeStudies([first, second]));
  assert.deepEqual(batch.map(s => s.transitions), [2, 1]);
  assert.equal(batch[0].entries.filter(e => e[1] >= 0).length, 1);
  assert.equal(batch[1].entries.filter(e => e[1] >= 0).length, 0);
  assert.throws(() => summarize([onset(0, 23)]), RangeError);
});

test('nearest keys split ties evenly before collision weighting their prime aliases', () => {
  const keys = keyShares(new Map([[3, { volume: 1 }], [179, { volume: 3 }], [5, { volume: 4 }]]));
  assert.deepEqual(keys[24], [[3, 0.25], [179, 0.75]]);
  assert.deepEqual(keys[25], [[3, 0.125], [179, 0.375], [5, 0.5]]);
  assert.deepEqual(keys[0], keys[24]);
  assert.deepEqual(keys[127], [[5, 1]]);
  for (const shares of keys) near(shares.reduce((sum, [, w]) => sum + w, 0), 1);
});

test('both studies affect predictions, including unclamped timing and contextual carry', t => {
  const studies = encodeStudies([first, second, first]);
  const model = openCollective(':memory:', { trace, studies, now: () => 0 });
  t.after(model.close);
  assert.deepEqual(model.imported, [2, 1]);
  const base = model.exchange({ note: 2 });
  const contextual = model.exchange({ note: 2, before: 1 });
  const [,, mass, moment] = byTarget(base, 5);
  near(mass, decay(0.075));
  near(moment / mass, 0.075);
  near(byTarget(contextual, 5)[2], mass * (1 + decay(0.5)));
  near(byTarget(contextual, 2)[2], decay(1.5));
  near(base.tempo[0], decay(0.5) + decay(0.075) + decay(1.5));
  near(base.tempo[1], 0.5 * decay(0.5) + moment + 1.5 * decay(1.5));
  assert.deepEqual(model.exchange({ note: 3 }).edges, []);
  const memory = primeMemory(trace.targets, trace.weightUnit);
  const source = new Map([[3, 1]]);
  const offline = memory.predict(source);
  const learned = memory.predict(source, undefined, memory.projection(contextual, memory.clock));
  assert.equal(offline.has(2), false);
  near(learned.get(2).interval, 1.5);
  assert.ok(learned.get(5).interval < offline.get(5).interval);
});

test('visitor sums survive study import, rest and motion decay both, and restart never retrains', t => {
  const dir = mkdtempSync(join(tmpdir(), 'studies-'));
  const filename = join(dir, 'collective.sqlite');
  let wall = 10000;
  const open = (...studies) => openCollective(filename, {
    trace, studies: studies.length ? encodeStudies(studies) : undefined, now: () => wall,
  });
  let model = open();
  t.after(() => { model.close(); rmSync(dir, { recursive: true, force: true }); });
  const motion = { seconds: 1, path: 0, slip: 0, release: referenceTime };
  model.exchange({ before: 1, note: 2, motion, train: { gap: 1, path: 0, id: randomUUID() } });
  model.close();
  wall += 86400000;
  model = open(first);
  const sum = decay(1) * decay(86400 / 10000) + decay(0.5);
  near(byTarget(model.exchange({ note: 1 }), 3)[2], sum);
  wall += 1000;
  model.exchange({ note: 0, motion });
  near(byTarget(model.exchange({ note: 1 }), 3)[2], sum * decay(1));
  model.close();
  wall += 43200000;
  model = open(first, second);
  assert.deepEqual(model.imported, [1]);
  const current = model.exchange({ note: 1 });
  near(byTarget(current, 3)[2], sum * decay(1) * decay(43200 / 10000));
  model.close();
  model = open(second, first);
  assert.deepEqual(model.imported, []);
  assert.deepEqual(model.exchange({ note: 1 }), current);
  assert.throws(() => model.exchange({ note: 1, studies: encodeStudies([second]) }), RangeError);
});

test('bad bundles cannot partially train the collective model', t => {
  for (const invalid of [
    '', 'broken', encodeStudies([]), encodeStudies([first, { ...second, transitions: 7 }]),
    encodeStudies([{ transitions: 1, entries: [[1, -1, 130, 1, 1, 0]] }]),
  ]) assert.throws(() => decodeStudies(invalid), RangeError);

  const dir = mkdtempSync(join(tmpdir(), 'studies-'));
  const filename = join(dir, 'collective.sqlite');
  const studies = encodeStudies([first, summarize([onset(0, 23), onset(1e6, 24)])]);
  assert.throws(() => openCollective(filename, { trace, studies }), RangeError);
  const model = openCollective(filename, { trace });
  t.after(() => { model.close(); rmSync(dir, { recursive: true, force: true }); });
  assert.deepEqual(model.exchange({ note: 1 }), { tempo: [0, 0], edges: [] });
  assert.throws(() => openCollective(filename, { trace, studies }), RangeError, 'receipt also rolled back');
});

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { brotliCompressSync } from 'node:zlib';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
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

test('one vote per chord, distinct gaps per key and no file boundary transition', () => {
  const mixed = summarize([onset(0, 23), { seconds: 0.2, velocities: new Map([[24, 40], [26, 120]]) },
    onset(1, 23), onset(1.6, 24)]);
  const pairs = mixed.entries.filter(e => e[1] === -1 && e[0] === 23);
  assert.deepEqual(pairs, [
    [23, -1, 24, 0.25, 0.2, 0], [23, -1, 24, 1, 1.6 - 1, 0], [23, -1, 26, 0.75, 0.2, 0],
  ]);
  const batch = decodeStudies(encodeStudies([first, second]));
  assert.deepEqual(batch.map(s => s.transitions), [2, 1]);
  assert.equal(batch[0].entries.filter(e => e[1] >= 0).length, 1);
  assert.equal(batch[1].entries.filter(e => e[1] >= 0).length, 0);
  assert.throws(() => summarize([onset(0, 23)]), RangeError);
});

test('decay uses each measured gap and its own preceding gap before summing weights and durations', t => {
  const study = summarize([
    onset(0, 23), onset(16, 24), { seconds: 16.25, velocities: new Map([[26, 40], [23, 120]]) },
    onset(16.75, 23), onset(17, 24), { seconds: 33, velocities: new Map([[26, 120], [23, 40]]) },
    onset(33.5, 23), onset(34.5, 24), onset(34.75, 26),
  ]);
  const studies = encodeStudies([study]);
  const [decoded] = decodeStudies(studies);
  assert.deepEqual(decoded.entries.filter(([p,, q]) => p === 24 && q === 26), [
    [24, -1, 26, 1.25, 0.25, 0], [24, -1, 26, 0.75, 16, 0],
    [24, 23, 26, 1, 0.25, 1], [24, 23, 26, 0.25, 0.25, 16], [24, 23, 26, 0.75, 16, 0.25],
  ]);
  const model = openCollective(':memory:', { trace, studies, now: () => 0 });
  t.after(model.close);
  const base = model.exchange({ note: 2 });
  const contextual = model.exchange({ note: 2, before: 1 });
  // Direct event-by-event reference for prime 3 → 5, with and without preceding prime 2.
  for (const [result, carry] of [[base, false], [contextual, true]]) {
    let mass = 0, moment = 0;
    for (const [share, gap, prior] of [[0.25, 0.25, 16], [0.75, 16, 0.25], [1, 0.25, 1]]) {
      const retained = share * decay(gap) * (carry ? 1 + decay(prior) : 1);
      mass += retained;
      moment += gap * retained;
    }
    const edge = byTarget(result, 5);
    near(edge[2], mass);
    near(edge[3], moment);
  }
  // All edges in this trace have diameter 12. Each chord contributes one vote to tempo.
  const gaps = [16, 0.25, 0.5, 0.25, 16, 0.5, 1, 0.25];
  near(base.tempo[0], gaps.reduce((sum, gap) => sum + decay(gap), 0));
  near(base.tempo[1], gaps.reduce((sum, gap) => sum + gap * decay(gap), 0));
});

test('equal mean gaps with different rhythms have distinct receipts and retained weights', t => {
  // Same first and last gaps, hence identical pair and context means in both studies.
  const repeated = middle => summarize([0, 1, middle, 17.25, 18.25].map(seconds => onset(seconds, 23)));
  const uneven = repeated(1.25), even = repeated(9.125);
  const studies = encodeStudies([uneven, even, uneven]);
  const model = openCollective(':memory:', { trace, studies, now: () => 0 });
  t.after(model.close);
  assert.deepEqual(model.imported, [4, 4]);
  const mass = byTarget(model.exchange({ note: 1 }), 2)[2];
  near(mass, 4 * decay(1) + decay(0.25) + decay(16) + 2 * decay(8.125));
});

test('duplicate and out-of-order joint gaps are rejected even when vote totals match', () => {
  const study = summarize([0, 1, 3, 4].map(seconds => onset(seconds, 23)));
  const [a, b, ...contexts] = study.entries;
  for (const entries of [[b, a, ...contexts], [a, [...b.slice(0, 4), a[4], 0], ...contexts]]) {
    assert.throws(() => decodeStudies(encodeStudies([{ ...study, entries }])), RangeError);
  }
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

// Four gaps with the same first and last values as in the equal-means test.
const exact = summarize([0, 1, 1.25, 17.25, 18.25].map(seconds => onset(seconds, 23)));
const averaged = {
  ...exact, entries: [[23, -1, 23, 4, 4.5625, 0], [23, 23, 23, 3, 5.75, 5.75]],
};
const v1 = brotliCompressSync(Buffer.from(JSON.stringify({ version: 1, studies: [averaged] }))).toString('base64');
const upgrade = { studies: v1, corrections: encodeStudies([exact]) };

function legacyDatabase(t) {
  const dir = mkdtempSync(join(tmpdir(), 'study-upgrade-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const filename = join(dir, 'collective.sqlite');
  assert.equal(decodeStudies(v1)[0].id, exact.legacyId);
  // Recreate the original database using the measured v1 moments and receipt.
  const model = openCollective(filename, { trace, now: () => 1000, studies: encodeStudies([averaged]) });
  model.close();
  const db = new DatabaseSync(filename);
  db.prepare('UPDATE studies SET id=?').run(exact.legacyId);
  db.close();
  return filename;
}

test('correcting a v1 receipt preserves subsequent visits and original exposure across restarts', t => {
  const filename = legacyDatabase(t);
  let wall = 1000;
  const open = (path, options) => openCollective(path, { trace, now: () => wall, ...options });
  const direct = open(':memory:', { studies: upgrade.corrections });
  let model = open(filename);
  t.after(() => { direct.close(); model.close(); });
  wall += 1000;
  const visit = { before: 1, note: 1, motion: { seconds: 1, path: 4, slip: 0.1, release: 0.08 },
    train: { id: randomUUID(), gap: 0.4, path: 2 } };
  for (const db of [model, direct]) db.exchange(visit);
  model.close();
  wall += 86_400_000;
  for (const expected of [[4], []]) {
    model = open(filename, upgrade);
    assert.deepEqual(model.corrected, expected);
    assert.deepEqual(model.imported, []);
    for (const query of [{ note: 1 }, { note: 1, before: 1 }]) {
      const result = model.exchange(query), reference = direct.exchange(query);
      for (const i of [0, 1]) {
        near(result.tempo[i], reference.tempo[i]);
        near(result.edges[0][2 + i], reference.edges[0][2 + i]);
      }
    }
    if (expected.length) model.close();
    wall += 10000;
  }
  const dir = dirname(filename);
  const copies = readdirSync(dir).filter(name => name.includes('.before-timing-'));
  assert.equal(copies.length, 1);
  const snapshot = new DatabaseSync(join(dir, copies[0]), { readOnly: true });
  assert.equal(snapshot.prepare('SELECT id FROM studies').get().id, exact.legacyId);
  assert.equal(snapshot.prepare('SELECT count(*) AS n FROM study_corrections').get().n, 0);
  snapshot.close();
});

test('legacy correction rolls back on missing exposure evidence or an unrelated study', t => {
  const filename = legacyDatabase(t);
  const db = new DatabaseSync(filename);
  t.after(() => db.close());
  db.exec('UPDATE stats SET mass=mass+1');
  const snapshot = () => db.prepare('SELECT * FROM stats').all();
  const before = snapshot();
  assert.throws(() => openCollective(filename, { trace, ...upgrade }), /exposure/);
  assert.throws(() => openCollective(filename, { trace, ...upgrade, corrections: encodeStudies([first]) }), /Mismatched/);
  assert.deepEqual(snapshot(), before);
  assert.equal(db.prepare('SELECT count(*) AS n FROM studies').get().n, 1);
  assert.equal(db.prepare('SELECT count(*) AS n FROM study_corrections').get().n, 0);
});

test('a rounding tie uses the installed receipt and checks every timing value', t => {
  const filename = legacyDatabase(t);
  const tied = summarize([0, 1.000001, 1.250001, 17.250001, 18.250002].map(seconds => onset(seconds, 23)));
  const alternative = { ...tied, legacyId: '0'.repeat(64) };
  const options = { trace, now: () => 1000, studies: v1 };
  const wrong = summarize([0, 1.5, 2, 17, 18.25].map(seconds => onset(seconds, 23)));
  assert.throws(() => openCollective(filename, { ...options,
    corrections: encodeStudies([{ ...wrong, legacyId: exact.legacyId }]) }), /intervals/);
  const model = openCollective(filename, { ...options, corrections: encodeStudies([alternative]) });
  t.after(model.close);
  assert.deepEqual(model.corrected, [4]);
  assert.deepEqual(model.imported, []);
});

test('a cleared legacy bundle is recoverable only with matching digests and a stored receipt', t => {
  const filename = legacyDatabase(t);
  const options = { trace, now: () => 2000, corrections: upgrade.corrections };
  assert.throws(() => openCollective(':memory:', options), /Missing version 1 receipt/);
  assert.throws(() => openCollective(filename, { ...options,
    corrections: encodeStudies([{ ...exact, legacyId: '0'.repeat(64) }]) }), /bundle required/);
  const model = openCollective(filename, options);
  assert.deepEqual(model.corrected, [4]);
  assert.deepEqual(model.imported, []);
  model.close();
  const restarted = openCollective(filename, options);
  t.after(restarted.close);
  assert.deepEqual(restarted.corrected, []);
  assert.deepEqual(restarted.imported, []);
});

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openCollective } from '../collective.mjs';
import { graphDatabase } from '../src/colonization/collective-migration.js';
import { primesThrough } from '../src/k-theory/k0.js';

// Synthetic data on the old prime alphabet. Only the old normalization,
// 2 -> 3 diameter and tempo diameter below are from the public bank.
const oldUnit = 9151048.199885942, phaseUnit = 1462764.0271599658, unit = 1e6;
const primes = [...primesThrough(1000)];
const trace = {
  roots: 1, nodes: [-1, 0, 0, 0].map(parent => ({ parent })), weightUnit: unit,
  votes: [[], [{ label: 2 }], [{ label: 3 }], [{ label: 5 }]],
  buds: new Map([1049, 1051, 1061].map((prime, i) => [i + 1, { prime }])),
  targets: primes.map((label, i) => ({
    label, partner: primes[(i + 1) % primes.length], weight: unit, color: [1728 * unit, 0, 0],
  })),
};
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-12, x + ' differs from ' + y);

function fixture(t, destination = trace) {
  const directory = mkdtempSync(join(tmpdir(), 'collective-graph-'));
  const file = join(directory, 'memory.sqlite');
  const phase = join(directory, 'memory-b1ea0e6a3cbcb607aa485f48224c6ac384e563e8ccd125b22a0972c2cba6ab95.sqlite');
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return { file, phase, next: graphDatabase(file, destination) };
}

function oldDatabase(file, weightUnit = oldUnit) {
  openCollective(file, { trace: { ...trace, weightUnit }, now: () => 1000 }).close();
  const db = new DatabaseSync(file);
  db.exec(`
    UPDATE clock SET drag=4, path=2, slip=0.1, release=0.2;
    INSERT INTO stats VALUES(0,0,0,2,1.5,2,1), (2,0,3,1,0.5,1,0), (2,5,3,0.25,0.125,3,1);
    INSERT INTO receipts VALUES('retry',50000);
    INSERT INTO studies VALUES('original',1), ('replacement',1);
    INSERT INTO study_corrections VALUES('original','replacement');
  `);
  return db;
}

test('a smaller bank imports the phase sibling, retaining tempo and only supported edges and contexts', t => {
  const narrow = { ...trace, targets: trace.targets.slice(0, 3).map((target, i) =>
    i === 2 ? { ...target, partner: 2 } : target) };
  const { file, phase, next } = fixture(t, narrow);
  const stale = oldDatabase(file);
  stale.exec('UPDATE stats SET mass=42');
  stale.close();
  const old = oldDatabase(phase, phaseUnit);
  const open = () => openCollective(file, { trace: narrow, hosted: true, now: () => 10000 });
  try {
    old.exec(`
      INSERT INTO stats VALUES(997,0,3,2,1,0,0), (2,0,997,2,1,0,0), (2,997,3,2,1,0,0);
      UPDATE clock SET unit=1;
    `);
    // A corrupt newer snapshot must never resurrect the older database.
    assert.throws(open, /Incompatible collective snapshot/);
    old.prepare('UPDATE clock SET unit=?').run(phaseUnit);
    const model = open();
    const read = new DatabaseSync(next, { readOnly: true });
    try {
      const drag = 4 + 9 / (0.08 * Math.cbrt(phaseUnit) ** 2);
      const path = 2 + 0.1 * 0.2 * (1 - Math.exp(-9 / 0.2)) / (0.025 * Math.cbrt(phaseUnit));
      const factor = (a, b, d) => Math.exp(-(drag - a) / d ** 2 - (path - b) / d);
      const edge = factor(1, 0, 15.815009348239629);
      const context = 0.25 * factor(3, 1, 15.815009348239629);
      const response = model.exchange({ note: -2, before: -5 });
      near(response.tempo[0], 2 * factor(2, 1, 15.772615203651284));
      near(response.tempo[1], 1.5 * factor(2, 1, 15.772615203651284));
      assert.equal(response.edges.length, 1);
      near(response.edges[0][2], edge + context);
      near(model.exchange({ note: -2 }).edges[0][2], edge);
      assert.throws(() => model.exchange({ note: -997 }), RangeError);
      assert.equal(read.prepare('SELECT count(*) AS n FROM stats').get().n, 3);
      assert.equal(old.prepare('SELECT count(*) AS n FROM stats').get().n, 6);
      assert.equal(read.prepare('SELECT count(*) AS n FROM studies').get().n, 2);
      assert.equal(read.prepare('SELECT count(*) AS n FROM receipts').get().n, 1);
      assert.equal(read.prepare('SELECT count(*) AS n FROM study_corrections').get().n, 1);
    } finally {
      read.close();
      model.close();
    }
  } finally { old.close(); }
});

test('the hosted sibling imports the committed WAL once, preserving contexts, receipts and old decay', t => {
  const { file, next } = fixture(t);
  const old = oldDatabase(file);
  let wall = 10000;
  const open = () => openCollective(file, { trace, hosted: true, now: () => wall });
  let model = open();
  const read = new DatabaseSync(next, { readOnly: true });
  try {
    assert.equal(old.prepare('SELECT unit FROM clock').get().unit, oldUnit);
    assert.equal(old.prepare('SELECT sum(mass) AS m FROM stats').get().m, 3.25);
    assert.equal(read.prepare('SELECT unit FROM clock').get().unit, unit);
    for (const table of ['studies', 'receipts', 'study_corrections']) {
      const query = 'SELECT * FROM ' + table + ' ORDER BY 1';
      assert.deepEqual(read.prepare(query).all(), old.prepare(query).all());
    }
    const drag = 4 + 9 / (0.08 * Math.cbrt(oldUnit) ** 2);
    const path = 2 + 0.1 * 0.2 * (1 - Math.exp(-9 / 0.2)) / (0.025 * Math.cbrt(oldUnit));
    const factor = (a, b, d) => Math.exp(-(drag - a) / d ** 2 - (path - b) / d);
    const edge = factor(1, 0, 12.029188142380809);
    const context = 0.25 * factor(3, 1, 12.029188142380809);
    const current = model.exchange({ note: 1049, before: 1061 });
    near(current.tempo[0], 2 * factor(2, 1, 12.033902680763434));
    near(current.tempo[1], 1.5 * factor(2, 1, 12.033902680763434));
    near(current.edges[0][2], edge + context);
    near(current.edges[0][3], (edge + context) / 2);
    near(model.exchange({ note: -2 }).edges[0][2], edge);
    assert.throws(() => model.exchange({ note: 1 }), RangeError);
    wall += 1000;
    model.exchange({ note: 0, motion: { seconds: 1, slip: 0, release: 0.08, path: 0 } });
    const after = model.exchange({ note: 1049 });
    near(after.edges[0][2], edge * Math.exp(-1 / (0.08 * 12 ** 2)));
    model.close();
    old.exec('UPDATE stats SET mass=42');
    model = open();
    assert.deepEqual(model.exchange({ note: 1049 }), after);
  } finally {
    old.close();
    read.close();
    model.close();
  }
});

test('an unknown clock or invalid source row cannot create a partial import or consume receipts', t => {
  const { file, next } = fixture(t);
  const old = oldDatabase(file);
  const open = () => openCollective(file, { trace, hosted: true, now: () => 1500 });
  try {
    old.exec('UPDATE clock SET unit=1');
    assert.throws(open, /Incompatible collective snapshot/);
    old.prepare('UPDATE clock SET unit=?').run(oldUnit);
    old.exec('UPDATE stats SET drag=9 WHERE r=5');
    assert.throws(open, /Incompatible collective snapshot/);
    const read = new DatabaseSync(next, { readOnly: true });
    try {
      for (const table of ['clock', 'stats', 'receipts', 'studies', 'study_corrections'])
        assert.equal(read.prepare('SELECT count(*) AS n FROM ' + table).get().n, 0);
    } finally { read.close(); }
    old.exec('UPDATE stats SET drag=3 WHERE r=5');
    open().close();
  } finally { old.close(); }
});

test('a fresh volume uses graph content rather than target order or node numbers', t => {
  const { file, next } = fixture(t);
  assert.equal(graphDatabase(file, { ...trace, targets: trace.targets.toReversed() }), next);
  const targets = trace.targets.slice();
  targets[0] = { ...targets[0], weight: 5 };
  assert.notEqual(graphDatabase(file, { ...trace, targets }), next);
  const model = openCollective(file, { trace, hosted: true });
  try { assert.deepEqual(model.exchange({ note: 1049 }), { tempo: [0, 0], edges: [] }); }
  finally { model.close(); }
});

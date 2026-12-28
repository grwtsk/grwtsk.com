// Server only. The old file stays at its original path for rollback.
// The sibling name depends on source-prime volumes and weighted links,
// independently of root geometry, node indices and the target visit order.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join, parse } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { diameter, memoryGraph, survival } from './memory.js';
import { pairsOf } from './space.js';

const digest = value => createHash('sha256').update(value).digest('hex');

export function graphDatabase(previous, { targets, weightUnit }) {
  const { dir, name } = parse(previous);
  const links = targets.map(({ label, partner, weight, color }) =>
    [label, partner, weight, color?.reduce((a, b) => a + b)]);
  links.sort(([p, q], [a, b]) => p - a || q - b);
  const file = join(dir, name + '-' + digest(JSON.stringify([weightUnit, links])) + '.sqlite');
  const found = lstatSync(file, { throwIfNoEntry: false });
  if (found && !found.isFile()) throw new Error('Invalid collective destination');
  return file;
}

function verify(ok) {
  if (!ok) throw new Error('Incompatible collective snapshot');
}

// Newest first. A predecessor already includes its ancestors' surviving
// evidence, so import exactly one complete snapshot, never a sum of files.
const archives = [
  {
    // The same contacts served both 14e658d and e46ce94.
    url: new URL('./graph-e46ce94.json', import.meta.url),
    hash: '4646d9c8b6cf860ef046e5e31a7df1b202d06e176c4c6bd933cc9ac762fe4be5',
    unit: 105431468.70659406,
  },
  {
    url: new URL('./graph-648fce5.json', import.meta.url),
    hash: '99b595bd4a72849255976e0a6b249c76c3e0c13a9947afc0aa301ff63c44bbe8',
    unit: 4645248.693079365,
  },
  {
    url: new URL('./graph-ce6df39.json', import.meta.url),
    hash: '438a8a4199df22723b4662dbfb5a671ef4852824073d2db221aeac45a1da3218',
    unit: 1462764.0271599658,
  },
  {
    url: new URL('./prior-graph.json', import.meta.url),
    hash: '187d873876505d6aeccd4a60edacf207610ac104b9599e59753121c437695fef',
    unit: 9151048.199885942,
    original: true,
  },
];

// Reconstruct the decay parameters and file identity of a previous graph.
// The archives contain public spectrum counts, with primes in insertion order
// of memoryGraph.rows and n_pq as a strict lower triangle of 16-bit LE words.
// This preserves the original floating-point reduction of the tempo volume.
function priorGraph(archive) {
  const bytes = readFileSync(archive.url);
  verify(digest(bytes) === archive.hash);
  const { counts, support } = JSON.parse(bytes);
  const common = Buffer.from(support, 'base64'), targets = [];
  verify(common.length === pairsOf(counts.length) * 2);
  for (const [i, [label, n]] of counts.entries()) {
    for (const [j, [partner]] of counts.entries()) {
      if (i === j) continue;
      const slot = pairsOf(Math.max(i, j)) + Math.min(i, j);
      const weight = pairsOf(common.readUInt16LE(2 * slot));
      targets.push({ label, partner, weight, color: [pairsOf(n)] });
    }
  }
  const graph = memoryGraph(targets);
  verify(graph.unit === archive.unit);
  return { ...graph, targets, weightUnit: graph.unit };
}

function predecessor(previous, destination) {
  for (const archive of archives) {
    const prior = priorGraph(archive);
    const file = archive.original ? previous : graphDatabase(previous, prior);
    if (file === destination) continue;
    const found = lstatSync(file, { throwIfNoEntry: false });
    if (!found) continue;
    verify(found.isFile());
    return { file, prior };
  }
}

const nonnegative = x => Number.isFinite(x) && x >= 0;

// The caller holds the destination write transaction, including its
// empty-clock check. Read a single consistent source snapshot including
// committed WAL entries. A failed copy never marks the sibling initialized.
export function seedCollective(previous, destination, db, rows, unit, advance) {
  const snapshot = predecessor(previous, destination);
  if (!snapshot) return false;
  const { file, prior } = snapshot;
  verify([...prior.rows.keys()].some(p => rows.has(p)));
  const source = new DatabaseSync(file, { readOnly: true });
  try {
    source.exec('BEGIN');
    verify(source.prepare('PRAGMA quick_check').get().quick_check === 'ok');
    const clock = source.prepare('SELECT * FROM clock WHERE id=1').get();
    verify(clock && clock.unit === prior.unit && Number.isSafeInteger(clock.savedAt) &&
      clock.savedAt >= 0 && [clock.drag, clock.path, clock.slip, clock.release].every(nonnegative) &&
      clock.release > 0 && clock.release <= 4 && clock.slip <= 100);
    const at = advance(clock);
    const put = db.prepare('INSERT INTO stats VALUES(?,?,?,?,?,0,0)');
    for (const { p, r, q, mass, moment, drag, path } of source.prepare('SELECT * FROM stats').iterate()) {
      const tempo = p === 0 && r === 0 && q === 0;
      verify(tempo || (prior.rows.has(p) && prior.rows.has(q) && (r === 0 || prior.rows.has(r))));
      verify([mass, moment, drag, path].every(nonnegative) && drag <= clock.drag && path <= clock.path);
      // Restriction preserves the unconditional edge separately from any
      // lost contexts. Inactive labels remain in the previous database.
      if (!tempo && (!rows.has(p) || !rows.has(q) || (r && !rows.has(r)))) continue;
      const d = tempo ? prior.tempoDiameter : diameter(prior.rows.get(p), q);
      const decay = survival(at.drag - drag, at.path - path, d);
      put.run(p, r, q, mass * decay, moment * decay);
    }
    // Copy retry and study receipts so a restart never teaches a second
    // copy of a gesture or a previously imported or corrected study.
    for (const [table, a, b] of [['receipts', 'id', 'expires'], ['studies', 'id', 'transitions'],
      ['study_corrections', 'original', 'replacement']]) {
      const insert = db.prepare('INSERT INTO ' + table + ' VALUES(?,?)');
      for (const row of source.prepare('SELECT * FROM ' + table).iterate()) insert.run(row[a], row[b]);
    }
    // All rows are now contemporaneous. Start new exposure at zero and
    // continue the decaying slip without applying the away interval twice.
    db.prepare('INSERT INTO clock VALUES(1,?,?,0,0,?,?)').run(unit, at.savedAt, at.slip, at.release);
    return true;
  } finally {
    source.close();
  }
}

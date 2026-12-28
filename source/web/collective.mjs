import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { decodeStudies, learnStudy, matchCorrections, recoverLegacy } from './studies.mjs';
import { treeField } from './src/colonization/field.js';
import { growthTrace } from './src/colonization/trace.js';
import { budIdentities } from './src/colonization/bud-primes.js';
import { graphDatabase, seedCollective } from './src/colonization/collective-migration.js';
import { diameter, memoryGraph, primeShares, survival, unforced } from './src/colonization/memory.js';
import { referenceDiameter, referenceTime, referenceViscosity } from './src/colonization/dynamics.js';

function requireValid(ok) {
  if (!ok) throw new RangeError('Invalid memory request');
}

function fields(object, names) {
  requireValid(object && typeof object === 'object' && !Array.isArray(object) &&
    Object.keys(object).every(k => names.includes(k)));
}

function interval(seconds, path) {
  requireValid(Number.isFinite(seconds) && seconds >= 0 && seconds <= Number.MAX_SAFE_INTEGER &&
    Number.isFinite(path) && path >= 0 && path <= seconds * 100 / referenceDiameter);
}

function productionTrace() {
  const data = JSON.parse(readFileSync(new URL('./.generated/colony.json', import.meta.url), 'utf8'));
  const trace = growthTrace(treeField(data));
  trace.buds = budIdentities(trace);
  return trace;
}

// Derive every chord and link on the server. Clients can name a terminal
// bud or query a predicted prime, never assign weights or upload a model.
function instrument(trace) {
  const graph = memoryGraph(trace.targets, trace.weightUnit);
  const parents = new Set(trace.nodes.map(n => n.parent));
  const chords = new Map();
  for (let i = trace.roots; i < trace.nodes.length; i++) {
    if (parents.has(i)) continue;
    const shares = primeShares(trace.votes[i]);
    // A slot on the old graph may now name an unrelated chord. Only
    // unaddressed reference traces use node indices as their note IDs.
    if (trace.buds) {
      const { prime } = trace.buds.get(i);
      if (!Number.isSafeInteger(prime) || prime < 2 || chords.has(prime))
        throw new RangeError('Ambiguous bud address');
      chords.set(prime, shares);
    } else chords.set(i, shares);
  }
  function chord(note) {
    if (chords.has(note)) return chords.get(note);
    requireValid(Number.isInteger(note) && note < 0 && graph.rows.has(-note));
    return new Map([[-note, 1]]);
  }
  return { ...graph, chord };
}

// Global exposure advances once on the server timeline. An overlapping
// report contributes only its uncovered tail. Unobserved time is passive.
function advance(state, now, motion, unit) {
  const dt = Math.max(0, now - state.savedAt) / 1000;
  const active = motion ? Math.min(dt, motion.seconds) : 0;
  const rest = unforced(dt - active, unit, { ...state, viscosity: referenceViscosity });
  return {
    savedAt: Math.max(now, state.savedAt),
    drag: state.drag + rest.drag + active / referenceTime,
    path: state.path + rest.path + (active ? motion.path * active / motion.seconds : 0),
    slip: motion ? motion.slip : state.slip * Math.exp(-dt / state.release),
    release: motion?.release ?? state.release,
  };
}

// r=0 is the unconditional edge. Other r are preceding primes. The
// all-zero row is the global tempo. Each row carries its own exposure
// coordinates, so a query touches only the relevant prime rows.
export function openCollective(filename, {
  trace = productionTrace(), now = Date.now, studies, corrections, hosted = false,
} = {}) {
  const replacements = corrections ? decodeStudies(corrections) : [];
  const original = studies ? decodeStudies(studies) : replacements.map(recoverLegacy);
  const legacy = new Map(original.filter(s => s.legacy).map(s => [s.id, s]));
  const batch = corrections ? matchCorrections(original, replacements) : original.filter(s => !s.legacy);
  const { rows, unit, chord, tempoDiameter } = instrument(trace);
  const previous = filename;
  if (hosted) filename = graphDatabase(previous, trace);
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA busy_timeout=2000;
    PRAGMA journal_mode=WAL;
    PRAGMA max_page_count=196608;
    CREATE TABLE IF NOT EXISTS clock (
      id INTEGER PRIMARY KEY CHECK(id=1), unit REAL, savedAt INTEGER,
      drag REAL, path REAL, slip REAL, release REAL
    );
    CREATE TABLE IF NOT EXISTS stats (
      p INTEGER, r INTEGER, q INTEGER, mass REAL, moment REAL, drag REAL, path REAL,
      PRIMARY KEY (p,r,q)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, expires INTEGER);
    CREATE TABLE IF NOT EXISTS studies (id TEXT PRIMARY KEY, transitions INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS study_corrections (original TEXT PRIMARY KEY, replacement TEXT UNIQUE);
    CREATE INDEX IF NOT EXISTS expiry ON receipts(expires);
  `);
  const clock = db.prepare('SELECT * FROM clock WHERE id=1');
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!clock.get()) {
      const stamp = now();
      const copied = hosted && seedCollective(previous, filename, db, rows, unit,
        old => advance(old, stamp, undefined, old.unit));
      if (!copied)
        db.prepare('INSERT INTO clock VALUES(1,?,?,0,0,0,?)').run(unit, stamp, referenceTime);
    }
    if (clock.get().unit !== unit) throw new Error('Incompatible collective collision graph');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    db.close();
    throw error;
  }
  const move = db.prepare('UPDATE clock SET savedAt=?, drag=?, path=?, slip=?, release=? WHERE id=1');
  const expire = db.prepare('DELETE FROM receipts WHERE expires<=?');
  const accept = db.prepare('INSERT OR IGNORE INTO receipts VALUES(?,?)');
  const get = db.prepare('SELECT * FROM stats WHERE p=? AND r=? AND q=?');
  const select = db.prepare('SELECT * FROM stats WHERE p=? AND r=?');
  const put = db.prepare('INSERT OR REPLACE INTO stats VALUES(?,?,?,?,?,?,?)');

  function accumulator({ drag, path }) {
    return (p, r, q, d, mass, moment) => {
      if (!mass) return;
      const old = get.get(p, r, q);
      if (old) {
        const f = survival(drag - old.drag, path - old.path, d);
        mass += old.mass * f;
        moment += old.moment * f;
      }
      put.run(p, r, q, mass, moment, drag, path);
    };
  }

  // A v1 receipt lacks its exposure. The importer wrote every affected
  // statistic at that exposure and subsequent writes only move it forward.
  // Require an untouched row (both moments match exactly) at the earliest
  // coordinates, and reject conflicting evidence before changing anything.
  function replaceStudy(old, study) {
    let origin;
    function verify(ok) {
      if (!ok) throw new RangeError('Cannot establish original study exposure');
    }
    learnStudy(old.entries, rows, tempoDiameter, (p, r, q, d, mass, moment) => {
      if (!mass) return;
      const stat = get.get(p, r, q);
      verify(stat);
      if (stat.mass === mass && stat.moment === moment) {
        verify(!origin || (origin.drag === stat.drag && origin.path === stat.path));
        origin = stat;
      }
    });
    verify(origin);

    // Transport the difference to each row's existing timestamp. This
    // preserves earlier and later visitor votes, even after active motion.
    function adjust(sign) {
      return (p, r, q, d, mass, moment) => {
        if (!mass) return;
        const stat = get.get(p, r, q);
        if (sign > 0 && (!stat || stat.drag < origin.drag || stat.path < origin.path)) {
          // The v1 mean could have underflowed to zero on this link.
          return accumulator(origin)(p, r, q, d, mass, moment);
        }
        verify(stat && stat.drag >= origin.drag && stat.path >= origin.path);
        const f = survival(stat.drag - origin.drag, stat.path - origin.path, d);
        function combine(value, contribution) {
          const result = value + sign * contribution * f;
          verify(result >= -1e-11 * value);
          return Math.max(0, result);
        }
        put.run(p, r, q, combine(stat.mass, mass), combine(stat.moment, moment), stat.drag, stat.path);
      };
    }
    learnStudy(old.entries, rows, tempoDiameter, adjust(-1));
    learnStudy(study.entries, rows, tempoDiameter, adjust(1));
  }

  // Keep the original receipts for rollback. Never train from averages
  // on a fresh database or renew a study when the service restarts.
  if (legacy.size && !corrections)
    console.warn('Version 1 studies are read-only. Rebuild them from the original MIDI for exact timing.');
  const imported = [], corrected = [];
  if (batch.length) {
    // Snapshot only before an actual on-disk upgrade. VACUUM INTO includes
    // committed WAL data and refuses to overwrite an existing database.
    if (corrections && filename !== ':memory:') {
      try {
        const known = db.prepare('SELECT 1 FROM studies WHERE id=?');
        if (batch.some(s => known.get(s.legacyId) && !known.get(s.id))) {
          const snapshot = filename + '.before-timing-' + Date.now() + '.sqlite';
          db.prepare('VACUUM INTO ?').run(snapshot);
          const copy = new DatabaseSync(snapshot, { readOnly: true });
          try {
            if (copy.prepare('PRAGMA quick_check').get().quick_check !== 'ok')
              throw new Error('Invalid collective backup');
          } finally { copy.close(); }
          console.log('Verified pre-correction SQLite backup');
        }
      } catch (error) {
        db.close();
        throw error;
      }
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      const acceptStudy = db.prepare('INSERT OR IGNORE INTO studies VALUES(?,?)');
      const receipt = db.prepare('SELECT transitions FROM studies WHERE id=?');
      const replace = db.prepare('INSERT INTO study_corrections VALUES(?,?)');
      const fresh = [];
      for (const study of batch) {
        if (!acceptStudy.run(study.id, study.transitions).changes) continue;
        const prior = receipt.get(study.legacyId);
        if (prior) {
          if (!corrections || prior.transitions !== study.transitions)
            throw new RangeError('Supply the original collective study bundle for correction');
          replace.run(study.legacyId, study.id);
          replaceStudy(legacy.get(study.legacyId), study);
          corrected.push(study.transitions);
        } else if (corrections) {
          throw new RangeError('Missing version 1 receipt. Correction cannot add a new study.');
        } else fresh.push(study);
      }
      if (fresh.length) {
        const state = advance(clock.get(), now(), undefined, unit);
        const add = accumulator(state);
        for (const study of fresh) learnStudy(study.entries, rows, tempoDiameter, add);
        move.run(state.savedAt, state.drag, state.path, state.slip, state.release);
        imported.push(...fresh.map(s => s.transitions));
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      db.close();
      throw error;
    }
  }

  function exchange(data) {
    fields(data, ['note', 'before', 'train', 'motion']);
    const { note, before, train, motion } = data;
    const current = note === 0 ? null : chord(note);
    const context = before === undefined ? null : chord(before);
    requireValid(current || (motion && !context && !train));
    if (motion !== undefined) {
      fields(motion, ['seconds', 'path', 'slip', 'release']);
      interval(motion.seconds, motion.path);
      // A report covers one playback step. Never allow a remote clock
      // to turn hours of silence into hours of forced motion.
      requireValid(motion.seconds <= 4 && Number.isFinite(motion.slip) && motion.slip >= 0 &&
        motion.slip <= 100 && Number.isFinite(motion.release) && motion.release > 0 && motion.release <= 4);
    }
    let previous;
    if (train !== undefined) {
      fields(train, ['gap', 'path', 'via', 'priorGap', 'priorPath', 'id']);
      requireValid(note > 0 && before > 0 && motion && typeof train.id === 'string' &&
        /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(train.id));
      interval(train.gap, train.path);
      if (train.via !== undefined) {
        requireValid(train.via > 0);
        previous = chord(train.via);
        interval(train.priorGap, train.priorPath);
      } else requireValid(train.priorGap === undefined && train.priorPath === undefined);
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      const time = now();
      // Receipts cover network retries only. They contain no session,
      // note or timing history and have no effect on memory retention.
      if (train) expire.run(time);
      const fresh = !train || accept.run(train.id, time + 60000).changes === 1;
      const state = advance(clock.get(), time, fresh ? motion : undefined, unit);
      const { drag, path, savedAt, slip, release } = state;
      if (motion && fresh) move.run(savedAt, drag, path, slip, release);

      function factor(stat, d) {
        return survival(drag - stat.drag, path - stat.path, d);
      }
      if (train && fresh) {
        const add = accumulator(state);
        const prior = [];
        if (previous) for (const [r, w] of previous) {
          const d = Math.cbrt(rows.get(r).volume);
          prior.push([r, w * survival(train.priorGap / referenceTime, train.priorPath, d)]);
        }
        let total = 0;
        for (const [p, a] of context) for (const [q, b] of current) {
          const d = diameter(rows.get(p), q);
          const mass = a * b * survival(train.gap / referenceTime, train.path, d);
          total += mass;
          add(p, 0, q, d, mass, mass * train.gap);
          for (const [r, c] of prior) add(p, r, q, d, mass * c, mass * c * train.gap);
        }
        add(0, 0, 0, tempoDiameter, total, total * train.gap);
      }

      const edges = [];
      const beat = get.get(0, 0, 0);
      const f = beat ? factor(beat, tempoDiameter) : 0;
      const tempo = beat ? [beat.mass * f, beat.moment * f] : [0, 0];
      if (current) for (const p of current.keys()) {
        const estimates = new Map();
        function mix(r, share) {
          for (const stat of select.iterate(p, r)) {
            const weight = share * factor(stat, diameter(rows.get(p), stat.q));
            if (!(weight * stat.mass)) continue;
            let pair = estimates.get(stat.q);
            if (!pair) estimates.set(stat.q, pair = [p, stat.q, 0, 0]);
            pair[2] += stat.mass * weight;
            pair[3] += stat.moment * weight;
          }
        }
        mix(0, 1);
        if (context) for (const [r, w] of context) {
          const carry = train ? survival(train.gap / referenceTime, train.path, Math.cbrt(rows.get(r).volume)) : 1;
          mix(r, w * carry);
        }
        edges.push(...estimates.values());
      }
      db.exec('COMMIT');
      return { tempo, edges };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return { exchange, imported, corrected, close: () => db.close() };
}

import { createHash } from 'node:crypto';
import { brotliDecompressSync } from 'node:zlib';
import { primePitch } from './src/chamber/voices.js';
import { diameter, survival } from './src/colonization/memory.js';
import { referenceTime } from './src/colonization/dynamics.js';

function check(ok) {
  if (!ok) throw new RangeError('Invalid collective study');
}

// Only the process owner supplies this bundle. Never take study data over HTTP.
export function decodeStudies(encoded) {
  let payload;
  try {
    const bytes = brotliDecompressSync(Buffer.from(encoded, 'base64'), { maxOutputLength: 8 * 1024 * 1024 });
    payload = JSON.parse(bytes);
  } catch {
    throw new RangeError('Unreadable collective studies');
  }
  check([1, 2].includes(payload?.version) && Array.isArray(payload.studies) && payload.studies.length);
  const legacy = payload.version === 1;
  const key = k => Number.isInteger(k) && k >= 0 && k <= 127;
  const positive = v => Number.isFinite(v) && v > 0 && v <= Number.MAX_SAFE_INTEGER;
  return payload.studies.map(study => {
    const { transitions, entries } = study ?? {};
    check(Number.isSafeInteger(transitions) && transitions > 0 && Array.isArray(entries));
    let pairs = 0, contexts = 0, last = -1, lastGap, lastPrior;
    for (const entry of entries) {
      check(Array.isArray(entry) && entry.length === 6);
      const [p, r, q, mass, gap, priorGap] = entry;
      check(key(p) && key(q) && positive(mass) && positive(gap) &&
        (r === -1 ? priorGap === 0 : key(r) && positive(priorGap)));
      const index = (p * 129 + r + 1) * 128 + q;
      check(index > last || (!legacy && index === last &&
        (gap > lastGap || (gap === lastGap && priorGap > lastPrior))));
      lastGap = gap;
      lastPrior = priorGap;
      last = index;
      if (r === -1) pairs += mass;
      else contexts += mass;
    }
    // Legacy weights were rounded to nine significant digits.
    check(Math.abs(pairs - transitions) < transitions * 1e-8 &&
      Math.abs(contexts - (transitions - 1)) < transitions * 1e-8);
    const digest = createHash('sha256').update(JSON.stringify(entries)).digest('hex');
    if (legacy) return { id: digest, transitions, entries, legacy: true };
    const { legacyId } = study;
    check(typeof legacyId === 'string' && /^[a-f0-9]{64}$/.test(legacyId));
    return { id: 'v2:' + digest, legacyId, transitions, entries };
  });
}

// Different encoders can round a half-microsecond tie in either
// direction. Verify all v1 statistics against the full-precision bins.
// Only the installed v1 digest may identify the receipt to subtract.
function legacySummary(entries) {
  const summary = [];
  let row;
  for (const [p, r, q, mass, gap, prior] of entries) {
    if (!row || row[0] !== p || row[1] !== r || row[2] !== q) {
      row = [p, r, q, 0, 0, 0];
      summary.push(row);
    }
    row[3] += mass;
    row[4] += mass * gap;
    row[5] += mass * prior;
  }
  return summary;
}

// Operators can clear v1 from the environment after a successful import.
// Recover its rounded rows only if they reproduce the original digest.
// The database must independently confirm the same receipt before use.
export function recoverLegacy(study) {
  const mean = (time, mass) => Math.max(1, Math.round(1e6 * time / mass)) / 1e6;
  const entries = legacySummary(study.entries).map(([p, r, q, w, t, u]) =>
    [p, r, q, Number(w.toPrecision(9)), mean(t, w), r < 0 ? 0 : mean(u, w)]);
  const id = createHash('sha256').update(JSON.stringify(entries)).digest('hex');
  if (id !== study.legacyId) throw new RangeError('Original version 1 study bundle required');
  return { legacy: true, id, transitions: study.transitions, entries };
}

export function matchCorrections(original, replacements) {
  const available = new Set(original);
  function reject(reason) {
    throw new RangeError('Mismatched collective study correction: ' + reason);
  }
  if (original.length !== replacements.length || original.some(s => !s.legacy) ||
      replacements.some(s => s.legacy)) {
    const count = items => items.filter(s => s.legacy).length + ' legacy of ' + items.length;
    reject('original ' + count(original) + ', correction ' + count(replacements));
  }
  return replacements.map(study => {
    const summary = legacySummary(study.entries);
    let issue = 'transition count';
    const matches = [...available].filter(old => {
      if (old.transitions !== study.transitions) return false;
      issue = 'key count ' + old.entries.length + ' vs ' + summary.length;
      if (old.entries.length !== summary.length) return false;
      let keys = 0, weights = 0, intervals = 0, maxGapError = 0;
      for (let i = 0; i < summary.length; i++) {
        const [p, r, q, mass, time, prior] = summary[i];
        const [a, b, c, w, g, h] = old.entries[i];
        if (p !== a || r !== b || q !== c) keys++;
        // Nine significant digits, half a unit at the last place.
        const tolerance = 0.5 * 10 ** (Math.floor(Math.log10(mass)) - 8);
        if (Math.abs(w - mass) > tolerance + 1e-12 * mass) weights++;
        const error = Math.max(Math.abs(g - Math.max(1e-6, time / mass)),
          r < 0 ? 0 : Math.abs(h - Math.max(1e-6, prior / mass)));
        if (error > 0.50001e-6) intervals++;
        maxGapError = Math.max(maxGapError, error);
      }
      issue = keys + ' keys, ' + weights + ' weights, ' + intervals +
        ' intervals, maximum gap error ' + maxGapError + 's';
      return !keys && !weights && !intervals;
    });
    if (matches.length !== 1) reject(matches.length ? 'ambiguous study' : issue);
    const [match] = matches;
    available.delete(match);
    return { ...study, legacyId: match.id };
  });
}

// Invert the instrument's actual pitch map. Split ties equally between
// nearest sounding keys, then split each key by prime collision volume.
export function keyShares(rows) {
  const keyboard = new Map();
  for (const [p, { volume }] of rows) {
    const key = 21 + primePitch(p).rank;
    if (!keyboard.has(key)) keyboard.set(key, { total: 0, primes: [] });
    const group = keyboard.get(key);
    group.total += volume;
    group.primes.push([p, volume]);
  }
  check(keyboard.size);
  const keys = [...keyboard.keys()];
  return Array.from({ length: 128 }, (_, k) => {
    const distance = Math.min(...keys.map(key => Math.abs(key - k)));
    const nearest = keys.filter(key => Math.abs(key - k) === distance);
    return nearest.flatMap(key => {
      const { total, primes } = keyboard.get(key);
      return primes.map(([p, volume]) => [p, volume / (total * nearest.length)]);
    });
  });
}

// Zero external travel. Evaluate survival on each joint timing bin
// before adding mass and its duration moment. The two gaps in a triple
// must stay paired even when either gap occurs in several observations.
export function learnStudy(entries, rows, tempoDiameter, add) {
  const keys = keyShares(rows);
  const sources = new Map();
  for (const [source, via, target, weight, gap, priorGap] of entries) {
    const prior = via === -1 ? [[0, 1]] : keys[via].map(([r, c]) =>
      [r, c * survival(priorGap / referenceTime, 0, Math.cbrt(rows.get(r).volume))]);
    for (const [p, a] of keys[source]) {
      if (!sources.has(p)) sources.set(p, []);
      sources.get(p).push({ prior, target, weight: weight * a, gap });
    }
  }

  // Many overlapping keys can reach the same prime triple. Fold one
  // source row at a time, touching each SQLite statistic only once.
  let total = 0, time = 0;
  for (const [p, observations] of sources) {
    const contexts = new Map();
    for (const { prior, target, weight, gap } of observations) for (const [q, b] of keys[target]) {
      const d = diameter(rows.get(p), q);
      const mass = weight * b * survival(gap / referenceTime, 0, d);
      for (const [r, c] of prior) {
        if (!contexts.has(r)) contexts.set(r, new Map());
        const edges = contexts.get(r);
        if (!edges.has(q)) edges.set(q, { d, mass: 0, moment: 0 });
        const edge = edges.get(q);
        edge.mass += mass * c;
        edge.moment += mass * c * gap;
      }
    }
    for (const [r, edges] of contexts) for (const [q, edge] of edges) {
      add(p, r, q, edge.d, edge.mass, edge.moment);
      if (!r) {
        total += edge.mass;
        time += edge.moment;
      }
    }
  }
  check(total > 0 && Number.isFinite(time));
  add(0, 0, 0, tempoDiameter, total, time);
}

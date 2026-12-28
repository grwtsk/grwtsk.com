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

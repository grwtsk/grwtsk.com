import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync } from 'node:zlib';
import { midiOnsets } from './midi.mjs';

// A chord has one vote. Keep the joint timing distribution, without
// retaining a performance timeline or a transition between files.
export function summarize(onsets) {
  if (onsets.length < 2) throw new RangeError('Need at least two distinct onsets');
  const bins = new Map();
  // Reproduce the v1 digest only to recognize previously imported studies.
  // These sums never supply a weight or an interval to the new learner.
  const legacy = new Map();
  function add(p, r, q, weight, gap, priorGap) {
    const id = (p * 129 + r + 1) * 128 + q;
    const key = id + ':' + gap + ':' + priorGap;
    let row = bins.get(key);
    if (!row) bins.set(key, row = [p, r, q, 0, gap, priorGap]);
    row[3] += weight;
    let old = legacy.get(id);
    if (!old) legacy.set(id, old = [p, r, q, 0, 0, 0]);
    old[3] += weight;
    old[4] += weight * gap;
    old[5] += weight * priorGap;
  }
  let prior, before, last, priorGap;
  for (const { seconds, velocities } of onsets) {
    const total = [...velocities.values()].reduce((a, b) => a + b, 0);
    if (!Number.isFinite(seconds) || (before && seconds <= last) || !(total > 0))
      throw new RangeError('Expected increasing onsets with positive velocity');
    const chord = [...velocities].map(([key, velocity]) => [key, velocity / total]);
    const gap = seconds - last;
    if (before) for (const [p, a] of before) for (const [q, b] of chord) {
      add(p, -1, q, a * b, gap, 0);
      if (prior) for (const [r, c] of prior) add(p, r, q, a * b * c, gap, priorGap);
    }
    prior = before;
    before = chord;
    last = seconds;
    priorGap = gap;
  }
  const entries = [...bins.values()].sort((a, b) =>
    a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[4] - b[4] || a[5] - b[5]);
  const mean = (moment, mass) => Math.max(1, Math.round(1e6 * moment / mass)) / 1e6;
  const oldEntries = [...legacy.keys()].sort((a, b) => a - b).map(id => {
    const [p, r, q, mass, time, priorTime] = legacy.get(id);
    return [p, r, q, Number(mass.toPrecision(9)), mean(time, mass), r < 0 ? 0 : mean(priorTime, mass)];
  });
  const legacyId = createHash('sha256').update(JSON.stringify(oldEntries)).digest('hex');
  return { transitions: onsets.length - 1, entries, legacyId };
}

export function encodeStudies(studies) {
  return brotliCompressSync(Buffer.from(JSON.stringify({ version: 2, studies }))).toString('base64');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = process.argv.slice(2);
  if (!files.length) throw new Error('Provide one or more Standard MIDI files');
  const studies = files.map(file => {
    const onsets = midiOnsets(readFileSync(file));
    const study = summarize(onsets);
    console.error(onsets.length, 'onsets,', study.transitions, 'transitions,', study.entries.length, 'joint timing bins');
    return study;
  });
  process.stdout.write(encodeStudies(studies));
}

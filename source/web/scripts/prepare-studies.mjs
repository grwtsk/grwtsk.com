import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync } from 'node:zlib';
import { midiOnsets } from './midi.mjs';

// A chord has one vote. Keep only sufficient statistics indexed by keys,
// without a timeline, track identities, filenames or a cross-file context.
export function summarize(onsets) {
  if (onsets.length < 2) throw new RangeError('Need at least two distinct onsets');
  const sums = new Map();
  function add(p, r, q, weight, gap, priorGap) {
    const id = (p * 129 + r + 1) * 128 + q;
    let row = sums.get(id);
    if (!row) sums.set(id, row = [p, r, q, 0, 0, 0]);
    row[3] += weight;
    row[4] += weight * gap;
    row[5] += weight * priorGap;
  }
  let prior, before, last, priorGap;
  for (const { seconds, velocities } of onsets) {
    const total = [...velocities.values()].reduce((a, b) => a + b, 0);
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
  // Stable key order gives each study a repeatable identity. Intervals
  // are velocity-weighted means, in seconds, to microsecond precision.
  const mean = (moment, mass) => Math.max(1, Math.round(1e6 * moment / mass)) / 1e6;
  const entries = [...sums.keys()].sort((a, b) => a - b).map(id => {
    const [p, r, q, mass, time, priorTime] = sums.get(id);
    return [p, r, q, Number(mass.toPrecision(9)), mean(time, mass), r < 0 ? 0 : mean(priorTime, mass)];
  });
  return { transitions: onsets.length - 1, entries };
}

export function encodeStudies(studies) {
  return brotliCompressSync(Buffer.from(JSON.stringify({ version: 1, studies }))).toString('base64');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = process.argv.slice(2);
  if (!files.length) throw new Error('Provide one or more Standard MIDI files');
  const studies = files.map(file => {
    const onsets = midiOnsets(readFileSync(file));
    const study = summarize(onsets);
    console.error(onsets.length, 'onsets,', study.transitions, 'transitions,', study.entries.length, 'key aggregates');
    return study;
  });
  process.stdout.write(encodeStudies(studies));
}

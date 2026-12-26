// Run offline with node scripts/generate-clock.mjs after changing the score.
// Only elapsed ticks at block boundaries enter the browser bundle.
import { readFileSync, writeFileSync } from 'node:fs';
import { dayTicks, finishAt, limit, playbackRange } from '../src/chamber/score/predictor.js';
import { ticksForGap } from '../src/domain/score-map.js';

const scores = readFileSync(new URL('../public/spectrum/scores.bin', import.meta.url));
if (scores.length !== 2 * (limit + 1)) throw new Error('Incomplete spectral reference');
const threshold = (2 / 3) * 24_000;
const deltas = [];
let previous, start = 0, ticks = 0;
for (let base = 2; base <= finishAt;) {
  const { last } = playbackRange(base);
  let found = false;
  for (let x = base; x <= last; x++) {
    const value = scores.readInt16LE(2 * x);
    if (value === threshold) throw new Error('Ambiguous rounded score at ' + x);
    if (value < threshold) continue;
    if (previous) ticks += ticksForGap(x - previous);
    else if (x !== 2) throw new Error('Missing first crossing');
    previous = x;
    if (found) continue;
    const delta = ticks - start;
    if (!Number.isInteger(delta) || delta > 255 || (base > 2 && delta <= 0))
      throw new Error('Invalid block duration at ' + base);
    deltas.push(delta);
    start = ticks;
    found = true;
  }
  if (!found) throw new Error('Empty score block at ' + base);
  base = last + 1;
}
if (previous !== finishAt || ticks !== dayTicks) throw new Error('Incomplete day');

const file = new URL('../src/chamber/score/time.js', import.meta.url);
const source = readFileSync(file, 'utf8');
const pattern = /const deltas = atob\(`[^`]*`\);/;
if (!pattern.test(source)) throw new Error('Missing clock data marker');
const encoded = Buffer.from(deltas).toString('base64').match(/.{1,96}/g).join('\n');
const updated = source.replace(pattern, 'const deltas = atob(`\n' + encoded + '\n`);');
if (process.argv.includes('--check')) {
  if (source !== updated) throw new Error('Run node scripts/generate-clock.mjs');
} else {
  writeFileSync(file, updated);
}

import { checkpoints } from './apertures.js';
import { packWindow, unpackWindow, payloadBits } from './ordinate-memory.js';
import { sweep } from './sweep.js';
import { ticksForGap } from '../../domain/score-map.js';

// Composition boundaries. No score, crossing, primality or cutoff data enter a scan.
export const finishAt = 827_969;
export const limit = 830_000;
export const dayTicks = 480_004;
const threshold = 2 / 3;
const tau = 2 * Math.PI;

export function phase(gamma, x) {
  return (gamma * Math.log(x)) % tau;
}

// Use a comparison window with nominal resolution 2πx/H <= 1 cell
// where the finite bank permits. The comparison is itself a measurement.
export function comparisonTier(end) {
  const height = Math.max(330, tau * end);
  return Math.max(0, checkpoints.findLastIndex(([h]) => h >= height));
}

function* candidates(tier) {
  const options = [];
  for (let i = checkpoints.length - 1; i >= tier; i--) {
    const [high, count] = checkpoints[i];
    // Thin the expensive end of the grid. Never assume that a failed window
    // excludes another one. Always include the comparison window itself.
    if (count > 8192 && i !== tier && (i - tier) % 4) continue;
    for (const bits of [6, 9, 13, 19]) {
      options.push({ tier: i, high, count, bits, payload: payloadBits(count, bits) });
    }
  }
  yield* options.sort((a, b) => a.payload - b.payload || a.count - b.count);
}

// A horizon is specified in score time, so short gaps admit more events.
// Include the preceding crossing for back-stepping, and reject *every*
// spurious intermediate hit, even if both endpoints still match.
function interval(signal, start, x, ticks) {
  let left = x - start - 1;
  while (left >= 0 && signal[left] <= threshold) left--;
  if (left < 0 && start !== 2) return null;
  let last = x, elapsed = 0;
  for (let i = x - start + 1; i < signal.length; i++) {
    if (signal[i] <= threshold) continue;
    elapsed += ticksForGap(start + i - last);
    last = start + i;
    if (elapsed >= ticks || last >= finishAt) return [Math.max(0, left), i];
  }
  return null;
}

function matches(scores, reference, offset) {
  for (let i = 0; i < scores.length; i++) {
    if (!Number.isFinite(scores[i]) || (scores[i] > threshold) !== (reference[i + offset] > threshold))
      return false;
  }
  return true;
}

export function* predict(z, x, ticks = 1) {
  if (!Number.isInteger(x) || x < 2 || x > finishAt || !(ticks > 0 && Number.isFinite(ticks)))
    throw new RangeError('Invalid spectral horizon');
  if (z.length !== checkpoints[0][1]) throw new RangeError('Incomplete spectrum');
  for (let radius = Math.max(12, Math.ceil(2 * Math.log(x))); ; radius *= 2) {
    const start = Math.max(2, x - radius);
    const end = Math.min(limit, x + 2 * radius);
    const tier = comparisonTier(end);
    const reference = yield* sweep(z, start, end - start + 1, checkpoints[tier][0], 19);
    if (!reference.every(Number.isFinite)) throw new RangeError('Invalid comparison signal');
    const range = interval(reference, start, x, ticks);
    if (!range) {
      if (radius >= 256) return null;
      continue;
    }
    const [lo, hi] = range;
    const first = start + lo;
    const length = hi - lo + 1;
    for (const option of candidates(tier)) {
      const trial = option.tier === tier && option.bits === 19
        ? reference.slice(lo, hi + 1)
        : yield* sweep(z, first, length, option.high, option.bits);
      if (!matches(trial, reference, lo)) continue;
      yield;
      const memory = packWindow(z, option.tier, option.bits);
      yield;
      const stored = unpackWindow(memory);
      const scores = yield* sweep(stored.z, first, length, stored.high, stored.bits);
      if (!matches(scores, reference, lo)) continue;
      // Discard the comparison. The published events come from the chosen
      // window alone. A block lives only while it serves the active cursor.
      const points = [];
      for (let i = 0; i < length; i++) if (scores[i] > threshold) points.push(first + i);
      return { ...option, anchor: x, first, memory, scores, points, comparisonTier: tier };
    }
    return null;
  }
}

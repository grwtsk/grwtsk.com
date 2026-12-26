import { checkpoints } from './apertures.js';
import { packWindow, unpackWindow, payloadBits } from './ordinate-memory.js';
import { sweep } from './sweep.js';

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
  return Math.max(
    0,
    checkpoints.findLastIndex(([h]) => h >= height),
  );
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

// Each block owns its anchors once. The overlap provides context for the
// moving aperture and for the next crossing across a block boundary.
export const span = 160;
const blockSize = 256;
export function playbackRange(x) {
  if (!Number.isInteger(x) || x < 2 || x > finishAt) throw new RangeError('Invalid score anchor');
  const base = 2 + Math.floor((x - 2) / blockSize) * blockSize;
  return {
    base,
    first: Math.max(2, base - span),
    last: Math.min(finishAt, base + blockSize - 1),
    end: Math.min(limit, base + blockSize - 1 + 2 * span),
  };
}

function matches(scores, reference) {
  for (let i = 0; i < scores.length; i++) {
    if (!Number.isFinite(scores[i]) || scores[i] > threshold !== reference[i] > threshold) return false;
  }
  return true;
}

// The detector uses the complete decoded prefix. Only its presentation is
// bounded. For long prefixes, i^exponent increases by at least one per step
// and includes both ends without losing the low ordinates to a large stride.
export function samplePrefix(z, high) {
  let count = z.length;
  while (count && z[count - 1] >= high) count--;
  if (!count || !(z[0] > 0)) throw new RangeError('Empty aperture');
  const size = Math.min(count, 109);
  const exponent = count > size ? Math.log(count - 1) / Math.log(size - 1) : 1;

  return Array.from({ length: size }, (_, i) => {
    const rank = i === size - 1 ? count - 1 : Math.floor(i ** exponent);
    return { rank, g: z[rank] };
  });
}

export function* predict(z, x, { live = false } = {}) {
  const { base, first, last, end } = playbackRange(x);
  if (z.length !== checkpoints[0][1]) throw new RangeError('Incomplete spectrum');
  const length = end - first + 1;
  const tier = comparisonTier(end);
  const reference = yield* sweep(z, first, length, checkpoints[tier][0], 19);
  if (!reference.every(Number.isFinite)) throw new RangeError('Invalid comparison signal');
  for (const option of candidates(tier)) {
    // Reject cheap misses early. Only a full replay can accept a candidate.
    const probe = yield* sweep(z, first, 32, option.high, option.bits);
    if (!matches(probe, reference)) continue;
    yield;
    const memory = packWindow(z, option.tier, option.bits);
    yield;
    const stored = unpackWindow(memory);
    const scores = yield* sweep(stored.z, first, length, stored.high, stored.bits);
    if (!matches(scores, reference)) continue;
    const points = [];
    for (let i = 0; i < length; i++) if (scores[i] > threshold) points.push(first + i);
    if (points.at(-1) <= last || !points.length) throw new Error('No crossing beyond score block');
    // Reduce only after the entire decoded prefix has passed the replay.
    // This keeps two 48 MB prefixes off the display thread at full height.
    const payload = live ? { sample: samplePrefix(stored.z, stored.high) } : { memory };
    return { ...option, base, first, last, end, ...payload, scores, points, comparisonTier: tier };
  }
  throw new Error('No agreeing spectral window');
}

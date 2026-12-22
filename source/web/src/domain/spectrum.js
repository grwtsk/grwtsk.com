import { detected, ticksForGap } from './score-map.js';
import { dependencySpace } from './dependency-space.js';

const partSize = 1_000_000;
const parts = Array.from({ length: 6 }, (_, i) => `freq-0${i}`);
const zeroCount = parts.length * partSize;
const cells = 830_001;
const bytes = new Map([...parts.map((name) => [name, 3 * partSize]), ['scores', 2 * cells], ['cuts', cells]]);

// The runtime follows outgoing edges to prerequisites. Readiness is
// computed after each bank finishes, independent of the arrival order.
export const spectrumDependencies = dependencySpace(
  new Map([
    ...parts.map((name) => [name, []]),
    ['freq', parts],
    ['scores', []],
    ['cuts', []],
    ['closedPoints', ['scores']],
    ['zeroLocus', ['closedPoints']],
    ['orbits', ['closedPoints']],
    ['bezier', ['freq', 'cuts', 'closedPoints']],
    ['chamber', ['bezier', 'zeroLocus', 'orbits']],
  ]),
);

/**
 * Detect the closed-point labels of the day score from the signed spectral
 * signal. The two-thirds threshold is expressed in units of 1/24,000.
 * @param {Int16Array} spectralSamples
 * @returns {Uint32Array} A fresh list in order of playback.
 */
export function closedPoints(spectralSamples) {
  const points = [];
  let ticks = 0;
  for (let x = 2; x < spectralSamples.length; x++) {
    if (!detected(spectralSamples[x])) continue;
    if (points.length) {
      const gap = x - points[points.length - 1];
      ticks += ticksForGap(gap);
    }
    points.push(x);
    if (ticks >= 480_000) break;
  }
  return Uint32Array.from(points);
}

// Cumulative little-endian 24-bit differences in units of 2^-19. Keep
// only the unfinished word between reads, never a second 18 MB input.
function ordinateDecoder(ordinates) {
  let position = 0;
  let accumulated = 0;
  let word = 0;
  let shift = 0;
  return (chunk) => {
    for (let i = 0; i < chunk.length; i++) {
      word |= chunk[i] << shift;
      shift += 8;
      if (shift === 24) {
        if (!word) throw new Error('Repeated ordinate in spectrum');
        accumulated += word;
        ordinates[position++] = accumulated / 524_288;
        word = shift = 0;
      }
    }
  };
}

function joinOrdinates(ordinates) {
  // Each parallel stream decoded from its own zero. The first difference
  // of a part is relative to the end of its predecessor. All sums are
  // exact binary fractions, independent of network arrival order.
  for (let start = partSize; start < zeroCount; start += partSize) {
    const base = ordinates[start - 1];
    for (let i = start; i < start + partSize; i++) ordinates[i] += base;
  }
  if (ordinates[zeroCount - 1] !== 3_112_287.1270923615) {
    throw new Error('Unexpected spectral endpoint');
  }
}

async function readBank(name, signal, consume, progress) {
  const response = await fetch(`/spectrum/${name}.bin`, { mode: 'same-origin', signal });
  if (!response.ok || !response.body) {
    throw new Error(`Cannot load ${name} spectrum bank (HTTP ${response.status})`);
  }
  const reader = response.body.getReader();
  let offset = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      if (offset + value.length > bytes.get(name)) throw new Error(`Oversized ${name} spectrum bank`);
      consume(value, offset);
      offset += value.length;
      progress(value.length);
    }
  } finally {
    reader.releaseLock();
  }
  if (offset !== bytes.get(name)) throw new Error(`Incomplete ${name} spectrum bank`);
}

/**
 * @param {{signal?: AbortSignal, onProgress?: (fraction: number, ready: Set<string>) => void}} [options]
 */
export async function loadSpectrum({ signal, onProgress } = {}) {
  signal?.throwIfAborted();
  const group = new AbortController();
  const abort = () => group.abort(signal.reason);
  signal?.addEventListener('abort', abort, { once: true });
  const ordinates = new Float64Array(zeroCount);
  const spectralSamples = new Int16Array(cells);
  const scoreBytes = new Uint8Array(spectralSamples.buffer);
  const cutsByCell = new Uint8Array(cells);
  const consume = new Map([
    ...parts.map((name, i) => [name, ordinateDecoder(ordinates.subarray(i * partSize, (i + 1) * partSize))]),
    ['scores', (chunk, offset) => scoreBytes.set(chunk, offset)],
    ['cuts', (chunk, offset) => cutsByCell.set(chunk, offset)],
  ]);
  const needed = [...spectrumDependencies.expand(['chamber'])];
  const banks = needed.filter((key) => bytes.has(key));
  const available = new Set(needed.filter((key) => !bytes.has(key)));
  const total = banks.reduce((n, key) => n + bytes.get(key), 0);
  let remaining = parts.length;
  let received = 0;
  let last = 0;
  function progress(count) {
    received += count;
    const fraction = received / total;
    if (fraction < 1 && fraction - last >= 0.01) {
      last = fraction;
      onProgress?.(fraction, spectrumDependencies.ready(available));
    }
  }
  try {
    onProgress?.(0, spectrumDependencies.ready(available));
    await Promise.all(
      banks.map(async (name) => {
        await readBank(name, group.signal, consume.get(name), progress);
        if (parts.includes(name) && --remaining === 0) joinOrdinates(ordinates);
        if (name === 'cuts' && cutsByCell.some((tier) => tier >= 70)) {
          throw new Error('Invalid spectral cutoff');
        }
        // The score file is always little-endian.
        if (name === 'scores' && new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) {
          const view = new DataView(scoreBytes.buffer);
          for (let i = 0; i < cells; i++) spectralSamples[i] = view.getInt16(2 * i, true);
        }
        available.add(name);
      }),
    );
    group.signal.throwIfAborted();
    onProgress?.(1, spectrumDependencies.ready(available));
    return { ordinates, spectralSamples, cutsByCell };
  } catch (error) {
    group.abort(error);
    throw error;
  } finally {
    signal?.removeEventListener('abort', abort);
  }
}

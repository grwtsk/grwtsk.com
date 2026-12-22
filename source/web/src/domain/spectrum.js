import { compileAffine, createAffine } from './affine.js';
import { dependencySpace } from './dependency-space.js';

const partSize = 1_000_000;
const parts = Array.from({ length: 6 }, (_, i) => `freq-0${i}`);
const zeroCount = parts.length * partSize;
const cells = 830_001;
const bytes = new Map([
  ...parts.map((name) => [name, 3 * partSize]),
  ['scores', 2 * cells],
  ['cuts', cells],
  ['apertures', 2 * cells],
]);

// The runtime follows outgoing edges to prerequisites. Readiness is
// computed after each bank finishes, independent of the arrival order.
export const spectrumDependencies = dependencySpace(
  new Map([
    ...parts.map((name) => [name, []]),
    ['affine', []],
    ['freq', [...parts, 'affine']],
    ['scores', []],
    ['cuts', []],
    ['apertures', []],
    ['closedPoints', ['scores', 'cuts', 'apertures', 'affine']],
    ['zeroLocus', ['closedPoints']],
    ['orbits', ['closedPoints']],
    ['bezier', ['freq', 'closedPoints']],
    ['chamber', ['bezier', 'zeroLocus', 'orbits']],
  ]),
);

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
 * @param {{signal?: AbortSignal, module?: WebAssembly.Module, onProgress?: (fraction: number, ready: Set<string>) => void}} [options]
 */
export async function loadSpectrum({ signal, onProgress, module } = {}) {
  signal?.throwIfAborted();
  const group = new AbortController();
  const affine = createAffine(module ?? (await compileAffine(signal)));
  signal?.throwIfAborted();
  affine.begin(parts.length, partSize);
  const abort = () => group.abort(signal.reason);
  signal?.addEventListener('abort', abort, { once: true });
  const spectralSamples = new Int16Array(cells);
  const scoreBytes = new Uint8Array(spectralSamples.buffer);
  const cutsByCell = new Uint8Array(cells);
  const apertures = new Uint8Array(2 * cells);
  const consume = new Map([
    ...parts.map((name, i) => [name, (chunk) => affine.feed(i, chunk)]),
    ['scores', (chunk, offset) => scoreBytes.set(chunk, offset)],
    ['cuts', (chunk, offset) => cutsByCell.set(chunk, offset)],
    ['apertures', (chunk, offset) => apertures.set(chunk, offset)],
  ]);
  const needed = [...spectrumDependencies.expand(['chamber'])];
  const banks = needed.filter((key) => bytes.has(key));
  const available = new Set(['affine']);
  let points;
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
        if (parts.includes(name) && --remaining === 0) {
          const z = affine.finish();
          if (z.length !== zeroCount || z.at(-1) !== 3_112_287.1270923615)
            throw new Error('Unexpected spectral endpoint');
          available.add('freq');
        }
        if (name === 'cuts' && cutsByCell.some((tier) => tier >= 70)) {
          throw new Error('Invalid spectral cutoff');
        }
        // The score file is always little-endian.
        if (name === 'scores' && new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) {
          const view = new DataView(scoreBytes.buffer);
          for (let i = 0; i < cells; i++) spectralSamples[i] = view.getInt16(2 * i, true);
        }
        available.add(name);
        if (!points && ['scores', 'cuts', 'apertures'].every((key) => available.has(key))) {
          points = affine.loadScore(spectralSamples, cutsByCell, apertures);
          if (points.length < 2) throw new Error('Incomplete closed-point sequence');
          available.add('closedPoints');
          available.add('zeroLocus');
          available.add('orbits');
        }
      }),
    );
    group.signal.throwIfAborted();
    if (!points || !available.has('freq')) throw new Error('Incomplete spectral dependencies');
    available.add('bezier');
    available.add('chamber');
    onProgress?.(1, spectrumDependencies.ready(available));
    return {
      affine,
      points,
      get ordinates() {
        return affine.ordinates();
      },
      spectralSamples,
      cutsByCell,
    };
  } catch (error) {
    group.abort(error);
    throw error;
  } finally {
    signal?.removeEventListener('abort', abort);
  }
}

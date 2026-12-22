import { compileAffine, createAffine } from './affine.js';
import { dependencySpace } from './dependency-space.js';

const partSize = 1_000_000;
const parts = Array.from({ length: 6 }, (_, i) => `freq-0${i}`);
const zeroCount = parts.length * partSize;
const bytes = new Map(parts.map((name) => [name, 3 * partSize]));

// The runtime follows outgoing edges to prerequisites. Readiness is
// computed after each bank finishes, independent of the arrival order.
export const spectrumDependencies = dependencySpace(
  new Map([
    ...parts.map((name) => [name, []]),
    ['affine', []],
    ['freq', [...parts, 'affine']],
    ['closedPoints', ['freq']],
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
  const affine = createAffine(module ?? (await compileAffine(signal)), { userCount: 0 });
  signal?.throwIfAborted();
  affine.begin(parts.length, partSize);
  const abort = () => group.abort(signal.reason);
  signal?.addEventListener('abort', abort, { once: true });
  const available = new Set(['affine']);
  const total = 3 * zeroCount;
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
    await Promise.all(parts.map(async (name, i) => {
      await readBank(name, group.signal, (chunk) => affine.feed(i, chunk), progress);
      available.add(name);
    }));
    group.signal.throwIfAborted();
    const z = affine.finish();
    if (z.length !== zeroCount || z.at(-1) !== 3_112_287.1270923615)
      throw new Error('Unexpected spectral endpoint');
    onProgress?.(1, spectrumDependencies.ready(spectrumDependencies.expand(['chamber'])));
    return {
      affine,
      get ordinates() {
        return affine.ordinates();
      },
    };
  } catch (error) {
    group.abort(error);
    throw error;
  } finally {
    signal?.removeEventListener('abort', abort);
  }
}

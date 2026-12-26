import { unpackWindow } from './score/ordinate-memory.js';
import { createFrame, spectrum } from './primitive.js';
import { sampleRate } from './additive.js';

// The detector can work on the following block in parallel. Send the packed
// window once per block and keep a copy available for a worker failure.
export function createFrames({ ready, onError }) {
  let worker, loaded, aperture, pending, timer;
  let serial = 0;
  const recent = new Map();

  function deliver({ id, frame, error }) {
    if (!pending || id !== pending.id) return;
    const { block, p, next, duration } = pending;
    pending = null;
    if (error || !frame || frame.p !== p || frame.next !== next ||
        frame.high !== block.high || frame.modes !== block.modes ||
        frame.field?.count !== frame.modes ||
        (duration && (!(frame.pcm instanceof Float32Array) ||
          frame.pcm.length !== Math.round(duration * sampleRate) ||
          !Number.isInteger(frame.pianoKey) || frame.pianoKey < 21 || frame.pianoKey > 108 ||
          !(Math.abs(frame.phrasing?.tempo) <= 1) || !(Math.abs(frame.phrasing?.timing) <= 1) ||
          frame.phrasing?.cents?.length !== 5 ||
          !frame.phrasing.cents.every(c => Number.isFinite(c) && Math.abs(c) <= 22)))) {
      return onError(new Error(error || 'Invalid spectral frame'));
    }
    // Keep the short scheduled queue available for pause and resume.
    recent.set(p, frame);
    if (recent.size > 8) recent.delete(recent.keys().next().value);
    ready();
  }

  function local() {
    const { id, block, p, next, duration } = pending;
    let scan;
    function advance() {
      if (pending?.id !== id) return;
      const until = performance.now() + 8;
      let step;
      try {
        if (loaded !== block) {
          aperture = spectrum(unpackWindow(block.memory));
          loaded = block;
        }
        scan ??= createFrame(aperture, block.points, p, next, duration);
        do step = scan.next(); while (!step.done && performance.now() < until);
      } catch (error) {
        return deliver({ id, error: error.message });
      }
      if (step.done) deliver({ id, frame: step.value });
      else timer = setTimeout(advance, 0);
    }
    timer = setTimeout(advance, 0);
  }

  function fallback() {
    worker?.terminate();
    worker = null;
    loaded = null;
    if (pending) local();
  }

  function at(block, p, next, duration) {
    if (recent.has(p)) return recent.get(p);
    if (pending) return null;
    const id = ++serial;
    pending = { id, block, p, next, duration };
    if (worker === null) local();
    else {
      try {
        if (!worker) {
          worker = new Worker(new URL('./frame.worker.js', import.meta.url), { type: 'module' });
          worker.onmessage = ({ data }) => deliver(data);
          worker.onerror = (event) => {
            event.preventDefault();
            fallback();
          };
        }
        const memory = loaded === block ? undefined : block.memory;
        worker.postMessage({ id, memory, points: block.points, p, next, duration });
        loaded = block;
      } catch {
        fallback();
      }
    }
    return null;
  }

  function dispose() {
    clearTimeout(timer);
    worker?.terminate();
    recent.clear();
    pending = worker = loaded = aperture = null;
  }

  return { at, dispose };
}

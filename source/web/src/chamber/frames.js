import { unpackWindow } from './score/ordinate-memory.js';
import { createFrame, spectrum } from './primitive.js';
import { inRange } from './voices.js';
import { sampleRate } from './additive.js';

// A second six-million-rank window costs about 96 MB just for z and hz.
// Reserve that overlap for large scans on multi-core desktops.
const dense = 1_000_000;

function validVoices(voices, limit) {
  return Array.isArray(voices) && voices.every((v, i) => inRange(v.frequency) &&
    Number.isInteger(v.rank) && v.rank > (voices[i - 1]?.rank ?? -1) && v.rank < limit &&
    v.velocity >= 0 && v.velocity <= 1 && v.level >= 0 && v.level <= 0.8);
}

export function createFrames({ ready, onError }) {
  const device = globalThis.navigator;
  let parallel = device?.hardwareConcurrency >= 4 && (device.deviceMemory ?? 8) >= 4 &&
    !device.userAgentData?.mobile && !globalThis.matchMedia?.('(pointer: coarse)')?.matches;
  const primary = {}, secondary = {};
  let serial = 0, wanted, disposed = false;
  const recent = new Map();

  function deliver(lane, { id, frame, error }) {
    if (!lane.pending || id !== lane.pending.id) return;
    const { block, p, next, duration } = lane.pending;
    lane.pending = null;
    if (error || !frame || frame.p !== p || frame.next !== next ||
        frame.high !== block.high || frame.modes !== block.modes ||
        (duration && (!(frame.pcm instanceof Float32Array) ||
          frame.pcm.length !== Math.round(duration * sampleRate) ||
          !Array.isArray(frame.voices) || !Number.isInteger(frame.outsideCount) ||
          frame.outsideCount < 0 || frame.voices.length + frame.outsideCount !== frame.modes ||
          !validVoices(frame.voices, frame.modes) || !validVoices(frame.wrapped, 88) ||
          !frame.wrapped.every(v => Math.abs(v.cents) <= 15) ||
          !(Math.abs(frame.phrasing?.tempo) <= 1) || !(Math.abs(frame.phrasing?.timing) <= 1) ||
          frame.phrasing?.cents?.length !== 5 ||
          !frame.phrasing.cents.every(c => Number.isFinite(c) && Math.abs(c) <= 22)))) {
      return onError(new Error(error || 'Invalid spectral frame'));
    }
    // Keep the short scheduled queue available for pause and resume.
    if (recent.size === 8) recent.delete(recent.keys().next().value);
    recent.set(p, frame);
    ready();
  }

  // The main-thread fallback always runs alone, in interruptible slices.
  function local() {
    const { id, block, p, next, duration } = primary.pending;
    let scan;
    function advance() {
      if (primary.pending?.id !== id) return;
      const until = performance.now() + 8;
      let step;
      try {
        if (primary.loaded !== block) {
          primary.aperture = spectrum(unpackWindow(block.memory));
          primary.loaded = block;
        }
        scan ??= createFrame(primary.aperture, p, next, duration);
        do step = scan.next(); while (!step.done && performance.now() < until);
      } catch (error) {
        return deliver(primary, { id, error: error.message });
      }
      if (step.done) deliver(primary, { id, frame: step.value });
      else primary.timer = setTimeout(advance, 0);
    }
    primary.timer = setTimeout(advance, 0);
  }

  function clear(lane) {
    clearTimeout(lane.timer);
    lane.worker?.terminate();
    lane.worker = lane.loaded = lane.aperture = lane.pending = undefined;
  }

  function fallback(lane) {
    const request = lane.pending;
    clear(lane);
    parallel = false;
    if (lane === primary) primary.worker = null;
    // A speculative failure must never cancel the requested crossing.
    if (!request || request.p !== wanted) return;
    if (lane === primary) clear(secondary);
    else if (primary.pending) clear(primary);
    start(primary, request);
  }

  function start(lane, request) {
    lane.pending = request;
    if (lane.worker === null) return local();
    try {
      if (!lane.worker) {
        const worker = new Worker(new URL('./frame.worker.js', import.meta.url), { type: 'module' });
        lane.worker = worker;
        worker.onmessage = ({ data }) => {
          if (lane.worker === worker) deliver(lane, data);
        };
        worker.onerror = (event) => {
          event.preventDefault();
          if (lane.worker === worker) fallback(lane);
        };
      }
      // Each worker decodes the packed block once and reuses it across legs.
      const { id, block, p, next, duration } = request;
      const memory = lane.loaded === block ? undefined : block.memory;
      lane.worker.postMessage({ id, memory, p, next, duration });
      lane.loaded = block;
    } catch {
      fallback(lane);
    }
  }

  function at(block, p, next, duration) {
    if (disposed) return null;
    wanted = p;
    if (recent.has(p)) return recent.get(p);
    if (primary.pending || secondary.pending) return null;
    if (!parallel || block.modes < dense) clear(secondary);
    start(primary, { id: ++serial, block, p, next, duration });
    return null;
  }

  function prefetch(block, p, next, duration) {
    if (disposed || !parallel || block.modes < dense || recent.has(p)) return;
    // As soon as a prefetched crossing becomes the requested one, the
    // previous worker can prepare its successor. Never speculate past it.
    const current = primary.pending ?? secondary.pending;
    const free = primary.pending ? secondary : primary;
    if (free.pending || current?.block !== block || current.p !== wanted || current.next !== p) return;
    start(free, { id: ++serial, block, p, next, duration });
  }

  function dispose() {
    disposed = true;
    clear(primary);
    clear(secondary);
    recent.clear();
  }

  return { at, prefetch, dispose };
}

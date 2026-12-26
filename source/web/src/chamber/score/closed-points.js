import { finishAt, playbackRange, predict } from './predictor.js';
import { windowHeader } from './ordinate-memory.js';

// One audible block and one successor. The lookahead may read the
// successor, but only a change of audible anchor promotes it.
export function createScore({ ordinates, ready, onError }) {
  let worker, request, active, upcoming, timeout;
  let serial = 0;
  let disposed = false;
  const successor = block => block.last === finishAt ? 2 : block.last + 1;

  function dispose() {
    disposed = true;
    clearTimeout(timeout);
    worker?.terminate();
    active = upcoming = request = worker = null;
  }

  function deliver({ id, result, error }) {
    if (disposed || !request || request.id !== id) return;
    const { x } = request;
    request = null;
    const range = playbackRange(x);
    let header;
    try {
      header = windowHeader(result?.memory);
    } catch {
      return onError(new Error(error || 'Invalid spectral block'));
    }
    if (
      error || !result ||
      Object.keys(range).some((key) => result[key] !== range[key]) ||
      result.scores?.length !== range.end - range.first + 1 ||
      !Array.isArray(result.points) || !(result.points.at(-1) > range.last) ||
      !Number.isInteger(result.modes) || result.modes < 1 || result.modes > result.count ||
      Object.keys(header).some((key) => header[key] !== result[key])
    ) return onError(new Error(error || 'Invalid spectral block'));
    // A clock seek can enter any block. Consecutive live blocks must
    // still agree across their overlap, including after a fresh seek.
    if (!active || x !== successor(active)) {
      active = result;
      upcoming = null;
    } else {
      for (let n = result.first; x !== 2 && n <= active.end; n++) {
        if (active.scores[n - active.first] > 2 / 3 !== result.scores[n - result.first] > 2 / 3)
          return onError(new Error('Conflicting spectral overlap'));
      }
      upcoming = result;
    }
    ready();
  }

  // A worker failure must not change the detector or install an old result.
  function local({ id, x }) {
    const scan = predict(ordinates, x);
    function advance() {
      if (disposed || !request || request.id !== id) return;
      const until = performance.now() + 8;
      let step;
      try {
        do {
          step = scan.next();
        } while (!step.done && performance.now() < until);
      } catch (error) {
        return deliver({ id, error: error.message });
      }
      if (step.done) deliver({ id, result: step.value });
      else timeout = setTimeout(advance, 0);
    }
    timeout = setTimeout(advance, 0);
  }

  function fallback() {
    worker?.terminate();
    worker = null;
    if (request) local(request);
  }

  function ask(x) {
    if (disposed || request?.x === x) return;
    request = { id: ++serial, x };
    if (worker === null) return local(request);
    try {
      if (!worker) {
        worker = new Worker(new URL('./spectral.worker.js', import.meta.url), { type: 'module' });
        worker.onmessage = ({ data }) => deliver(data);
        worker.onerror = (e) => {
          e.preventDefault();
          fallback();
        };
        const z = ordinates.slice();
        worker.postMessage({ z }, [z.buffer]);
      }
      worker.postMessage(request);
    } catch {
      fallback();
    }
  }

  function at(x) {
    const { base } = playbackRange(x);
    const cached = active?.base === base ? active : upcoming?.base === base ? upcoming : null;
    if (cached) {
      // Returning to the cached pair cancels an unrelated clock seek.
      if (request && request.x !== successor(active)) request = null;
      return cached;
    }
    ask(base);
    return null;
  }

  function enter(block) {
    if (block === upcoming) {
      active = upcoming;
      upcoming = null;
    }
    if (!upcoming) ask(successor(active));
  }

  return { at, enter, dispose };
}

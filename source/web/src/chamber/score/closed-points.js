import { timeGap } from './timing.js';
import { dayTicks, finishAt, limit, playbackRange, predict } from './predictor.js';

// Keep the playing block and one successor. Context cells may appear in
// both, but only the block owning an anchor can start a leg there.
export function createScore(chamber) {
  const profile = chamber.windowProfile;
  const session = {
    automatic: true,
    finishAt: chamber.finishAt ?? finishAt,
    limit,
    xmax: finishAt,
    pending: false,
  };
  const nominal = 86400 / (chamber.dayTicks ?? dayTicks);
  let worker, request, active, upcoming;
  let serial = 0;
  function cancel() {
    serial++;
    request = null;
    session.pending = false;
  }
  function dispose() {
    cancel();
    worker?.terminate();
    worker = null;
    active = upcoming = null;
  }
  function deliver({ id, result, error }) {
    if (id !== serial || !request || chamber.lifetime.aborted) return;
    const { x } = request;
    request = null;
    session.pending = false;
    if (error || !result || result.base !== x)
      return chamber.onError(new Error(error || 'Invalid spectral block'));
    if (!active || x === 2) {
      active = result;
      upcoming = null;
      if (!chamber.time.running) chamber.view.refresh();
    } else {
      if (x !== active.last + 1) return chamber.onError(new Error('Discontinuous score'));
      for (let n = result.first; n <= active.end; n++) {
        if (active.scores[n - active.first] > 2 / 3 !== result.scores[n - result.first] > 2 / 3)
          return chamber.onError(new Error('Conflicting spectral overlap'));
      }
      upcoming = result;
    }
    if (chamber.time.running) chamber.transport.ready();
  }
  // Identical computation in short time slices if a module worker is unavailable.
  function local({ id, x }) {
    const scan = predict(chamber.ordinates, x);
    function run() {
      if (id !== serial || chamber.lifetime.aborted) return;
      const until = performance.now() + 8;
      try {
        do {
          const next = scan.next();
          if (next.done) return deliver({ id, result: next.value });
        } while (performance.now() < until);
        setTimeout(run, 0);
      } catch (error) {
        deliver({ id, error: error.message });
      }
    }
    setTimeout(run, 0);
  }
  function ask(x) {
    if (request?.x === x) return;
    request = { id: ++serial, x };
    session.pending = true;
    if (worker === undefined) {
      try {
        worker = new Worker(new URL('./spectral.worker.js', import.meta.url), { type: 'module' });
        const z = chamber.ordinates.slice();
        worker.postMessage({ z }, [z.buffer]);
        worker.onmessage = ({ data }) => deliver(data);
        worker.onerror = (e) => {
          e.preventDefault();
          worker?.terminate();
          worker = null;
          if (request) local(request);
        };
      } catch {
        worker?.terminate();
        worker = null;
      }
    }
    if (worker) worker.postMessage(request);
    else local(request);
  }
  function forPlayback(x) {
    const { base } = playbackRange(x);
    const block = active?.base === base ? active : upcoming?.base === base ? upcoming : null;
    if (!block) {
      ask(base);
      return null;
    }
    const predicted = block.points.find((p) => p > x);
    return {
      anchor: x,
      predicted,
      target: predicted,
      required: block.high,
      bits: block.bits,
      count: block.count,
      tier: block.tier,
      locked: true,
      block,
    };
  }
  function dayTiming(L) {
    const incoming = L.timing?.incoming ?? chamber.time.queue.at(-1)?.timing?.lag ?? 0;
    return (L.timing = timeGap(
      {
        basis: L.timing?.basis ?? L.feel,
        secondsPerTick: nominal * ((chamber.time.period ?? 180) / 180),
        ticks: L.ticks,
        final: L.y === session.finishAt,
      },
      incoming,
      L.sequence,
    ));
  }
  function show(res) {
    const { required: high, bits, block } = res;
    if (block && block === upcoming) {
      active = block;
      upcoming = null;
    }
    // Start preparing the next window as soon as this one becomes audible.
    if (block && chamber.time.running && !upcoming && block.last < finishAt) ask(block.last + 1);
    Object.assign(profile.shape, { high, bits });
    chamber.ink.guide = {
      ...res,
      delta: (profile.tau * chamber.crests.cursor) / high,
      visible: res.locked && res.target >= profile.start && res.target <= profile.start + profile.span,
    };
    profile.spectrum();
  }
  function syncAuto() {
    const x = chamber.resolutionStudy.cursorCell();
    const res = forPlayback(x);
    show(res ?? { anchor: x, required: profile.shape.high, bits: 19, locked: false });
  }
  function neighbor(d) {
    const guide = chamber.ink.guide;
    if (!guide?.block) return null;
    const x = d > 0 ? guide.predicted : guide.block.points.findLast((p) => p < guide.anchor);
    return x ? { x } : null;
  }
  return Object.assign(session, { cancel, dispose, forPlayback, dayTiming, syncAuto, show, neighbor });
}

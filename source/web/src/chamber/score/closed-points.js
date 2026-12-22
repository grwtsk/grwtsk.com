import { timeGap } from './timing.js';
import { comparisonTier, dayTicks, finishAt, limit, predict } from './predictor.js';

// Only two transient measurement intervals are needed: the current interval
// and the one being prepared for playback. Seeking invalidates in-flight work.
export function createScore(chamber) {
  const profile = chamber.windowProfile;
  const session = {
    automatic: true,
    lastWave: '',
    zShape: profile.init(),
    eShape: { ...profile.init(), high: 330 },
    finishAt: chamber.finishAt ?? finishAt,
    limit,
    xmax: finishAt,
    pending: false,
  };
  const nominal = 86400 / (chamber.dayTicks ?? dayTicks);
  let worker, serial = 0, request, active, upcoming;
  let queuedStep = 0;
  function cancel() {
    serial++;
    request = null;
    queuedStep = 0;
    session.pending = false;
  }
  function dispose() {
    cancel();
    worker?.terminate();
    worker = null;
  }
  function deliver({ id, result, error }) {
    if (id !== serial || !request || chamber.lifetime.aborted) return;
    const { playback, x } = request;
    request = null;
    session.pending = false;
    if (error || !result || result.anchor !== x) {
      queuedStep = 0;
      if (playback) chamber.transport.pause(true);
      chamber.view.paint();
      return;
    }
    if (playback) {
      active = upcoming;
      upcoming = result;
      chamber.transport.ready();
    } else {
      active = result;
      upcoming = null;
      chamber.view.refresh();
      const direction = queuedStep;
      queuedStep = 0;
      if (direction) step(direction);
    }
  }
  // Identical computation in short time slices if a module worker is unavailable.
  function local({ id, x, ticks }) {
    const scan = predict(chamber.ordinates.slice(), x, ticks);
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
        deliver({ id, error });
      }
    }
    setTimeout(run, 0);
  }
  function ask(x, playback) {
    if (request?.x === x && request.playback === playback) return;
    cancel();
    // Cover the player's lookahead in ticks, never a fixed number of primes.
    const ticks = playback ? Math.ceil(1.8 / (nominal * chamber.time.period / 180)) : 1;
    request = { id: serial, x, ticks, playback };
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
  function measurement(block, anchor) {
    if (!block || anchor < block.first || anchor >= block.points.at(-1)) return null;
    const predicted = block.points.find(p => p > anchor);
    if (!predicted) return null;
    return {
      anchor, predicted, target: predicted, required: block.high, bits: block.bits,
      count: block.count, tier: block.tier, decisionCount: predicted - anchor,
      locked: true, block,
    };
  }
  function forPlayback(x) {
    const result = measurement(upcoming, x) ?? measurement(active, x);
    if (!result && x < finishAt) ask(x, true);
    return result;
  }
  function dayTiming(L) {
    const incoming = L.timing?.incoming ?? chamber.time.queue.at(-1)?.timing?.lag ?? 0;
    return (L.timing = timeGap({
      basis: L.timing?.basis ?? L.feel,
      secondsPerTick: nominal * ((chamber.time.period ?? 180) / 180),
      ticks: L.ticks,
      final: L.y === session.finishAt,
    }, incoming, L.sequence));
  }
  function show(res) {
    const { required: high, bits } = res;
    Object.assign(profile.shape, profile.init(), { high, bits });
    chamber.ink.guide = {
      ...res,
      delta: profile.tau * chamber.crests.cursor / high,
      visible: res.locked && res.target >= profile.start && res.target <= profile.start + profile.span,
    };
    profile.spectrum();
  }
  function syncAuto(keepWindow = false) {
    const x = chamber.resolutionStudy.cursorCell();
    const res = active?.anchor === x ? measurement(active, x) : null;
    if (keepWindow && !(res && res.required === profile.shape.high && res.bits === profile.shape.bits)) {
      cancel();
      chamber.ink.guide = { locked: false, delta: profile.tau * chamber.crests.cursor / profile.shape.high };
      profile.spectrum();
      return;
    }
    if (res) {
      if (request) cancel();
      show(res);
    } else {
      ask(x, false);
      show({ anchor: x, required: profile.checkpoints[comparisonTier(x)][0], bits: 19, locked: false });
    }
  }
  function neighbor(d) {
    if (profile.elliptic) return chamber.crests.atCursor()[d === 1 ? 'next' : 'prev'];
    const points = chamber.ink.guide?.block?.points;
    if (!points) return null;
    const anchor = chamber.time.leg?.x ?? chamber.crests.cursor;
    const x = d > 0 ? points.find(p => p > anchor) : points.findLast(p => p < anchor);
    return x ? { x } : null;
  }
  function step(direction) {
    const p = neighbor(direction);
    if (p && p.x <= finishAt) chamber.controls.seek(p.x);
    else if (request && !request.playback) queuedStep = direction;
    else if (!profile.elliptic && !chamber.ink.guide?.block && !chamber.time.running) {
      chamber.score.automatic = true;
      syncAuto();
      if (request) queuedStep = direction;
      else {
        const measured = neighbor(direction);
        if (measured && measured.x <= finishAt) chamber.controls.seek(measured.x);
      }
    }
  }
  return Object.assign(session, { cancel, dispose, forPlayback, dayTiming, syncAuto, show, neighbor, step });
}

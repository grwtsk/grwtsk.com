import { timeGap } from './timing.js';

export function createScore(chamber) {
  const session = {};
  // Cached type-3 nonuniform Fourier transform. Each signed sample is
  // -sum B(g/H)cos(g log n) * 2pi sqrt(n)/(H area log n), scaled by 24000.
  // The cache is available immediately on seek or if a worker is suspended.
  const limit = chamber.spectralSamples.length - 1,
    budget = 6000000;
  session.automatic = true;
  session.lastWave = '';
  session.zShape = chamber.windowProfile.init();
  session.eShape = {
    ...chamber.windowProfile.init(),
    high: 330,
  };
  function passes(x) {
    return chamber.affine.passes(x);
  }
  function minimum(n) {
    const selected = chamber.affine.next(n);
    if (!selected) return { anchor: n, target: null, predicted: null, locked: false };
    const { target, tier, stableTier } = selected;
    const [stableHeight, stableCount] = chamber.windowProfile.checkpoints[stableTier];
    const [required, count] = chamber.windowProfile.checkpoints[tier];
    // A one-block budget keeps seeking responsive. Larger searches have
    // their own measured crossings and run again on the worker.
    const direct =
      count <= 8192 && chamber.affine.initialized ? chamber.affine.probe(n, limit, required) : null;
    const predicted = direct ?? selected.predicted;
    return {
      anchor: n,
      target,
      predicted,
      measurement: direct === null ? 'cached' : 'direct',
      // A threshold oracle must exclude every earlier hit and include this one.
      decisionCount: predicted > n ? predicted - n : null,
      tier,
      stableTier,
      stableHeight,
      stableCount,
      count,
      required,
      locked: predicted === target && target <= limit,
    };
  }
  const finishAt = chamber.points.at(-1),
    xmax = finishAt,
    nominal = 86400 / chamber.dayTicks;
  function dayTiming(L) {
    // A resumed leg keeps its original incoming phase and unmodified gesture.
    const incoming = L.timing?.incoming ?? chamber.time.queue.at(-1)?.timing?.lag ?? 0;
    const gap = {
      basis: L.timing?.basis ?? L.feel,
      secondsPerTick: nominal * ((chamber.time.period ?? 180) / 180),
      ticks: L.ticks,
      final: L.y === finishAt,
    };
    return (L.timing = timeGap(gap, incoming, L.sequence));
  }
  function syncAuto(keepWindow = false) {
    const res = minimum(chamber.resolutionStudy.cursorCell());
    // The measured aperture table is conditional on these exact handles.
    if (!keepWindow)
      Object.assign(chamber.windowProfile.shape, chamber.windowProfile.init(), { high: res.required });
    chamber.ink.guide = {
      ...res,
      delta: (chamber.windowProfile.tau * chamber.crests.cursor) / chamber.windowProfile.shape.high,
      visible:
        res.target >= chamber.windowProfile.start &&
        res.target <= chamber.windowProfile.start + chamber.windowProfile.span,
    };
    chamber.windowProfile.spectrum();
  }
  function neighbor(d) {
    if (chamber.windowProfile.elliptic) return chamber.crests.atCursor()[d === 1 ? 'next' : 'prev'];
    if (d === 1)
      return {
        x: minimum(chamber.resolutionStudy.cursorCell()).target,
      };
    for (let n = Math.ceil(chamber.crests.cursor) - 1; n >= 2; n--)
      if (passes(n))
        return {
          x: n,
        };
    return null;
  }
  return Object.assign(session, {
    budget,
    xmax,
    passes,
    finishAt,
    minimum,
    limit,
    dayTiming,
    syncAuto,
    neighbor,
  });
}

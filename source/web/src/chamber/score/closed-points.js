import { detected } from '../../domain/score-map.js';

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
    return detected(chamber.spectralSamples[x]);
  }
  function minimum(n) {
    let target = n + 1,
      tier = chamber.windowProfile.checkpoints.length - 1;
    while (target <= limit) {
      tier = Math.min(tier, chamber.cutsByCell[target]);
      if (passes(target)) break;
      target++;
    }
    const [required, count] = chamber.windowProfile.checkpoints[tier];
    return {
      anchor: n,
      target,
      predicted: target,
      count,
      required,
      locked: target <= limit,
    };
  }
  const finishAt = chamber.points.at(-1),
    xmax = finishAt,
    nominal = 86400 / chamber.dayTicks;
  function dayTiming(L) {
    // Phase deviations are bounded by a fraction of one tick. Consecutive
    // offsets cancel, so tempo inflection cannot accumulate clock drift.
    if (L.timing) return L.timing;
    const lag = chamber.time.queue.at(-1)?.timing?.lag ?? 0;
    const next =
      L.y === finishAt
        ? 0
        : chamber.windowProfile.clamp(lag * 0.46 + (L.feel.ratio - 1) * L.ticks * 0.84, -0.43, 0.43);
    return (L.timing = {
      lag: next,
      duration: nominal * (L.ticks + next - lag),
    });
  }
  function syncAuto() {
    const res = minimum(chamber.resolutionStudy.cursorCell());
    chamber.windowProfile.shape.low = 0;
    chamber.windowProfile.shape.high = res.required;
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

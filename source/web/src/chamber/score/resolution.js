export function createResolutionStudy(chamber) {
  // Blind resolution experiment. A trial fixes the lower endpoint and the
  // normalized cubic handles, then refits the upper endpoint once per zero
  // count. Use midpoints between consecutive ordinates (endpoint weight is
  // zero), ending at H. The smallest supported span of a handle is 3.
  // 'required' denotes a tested cutoff, not a continuous or proven bound.
  const agreementDepth = 3;
  const cursorCell = () =>
    chamber.crests.stepped ? Math.round(chamber.crests.cursor) : Math.floor(chamber.crests.cursor);
  let experiment = null;
  function createSweep(bank, signed, profile) {
    const { low, h1, h2, r1, r2 } = profile;
    const { zeros, basis } = bank;
    const areaSlope = 0.15 * (r1 * (1 + h2) + r2 * (2 - h1));
    const startIndex = zeros.findIndex((g) => g > low);
    const cuts = [],
      memo = new Map(),
      buffer = new Float64Array(chamber.windowProfile.N);
    if (startIndex >= 0 && areaSlope > 0) {
      for (let k = startIndex; k < zeros.length; k++) {
        const next = zeros[k + 1] ?? 330;
        if (next < low + 3 && k + 1 < zeros.length) continue;
        const h = k + 1 === zeros.length ? 330 : Math.max(low + 3, (zeros[k] + next) / 2);
        cuts.push({
          h,
          count: k - startIndex + 1,
          area: areaSlope * (h - low),
          total: 0,
          w: null,
        });
      }
    }
    // Store each trial's exact weights once. The upper grip can move
    // independently of this cache. Reusing the log basis avoids new cosines.
    function prepare(cut) {
      const w = (cut.w = new Float64Array(cut.count));
      const trial = {
        low,
        high: cut.h,
        h1,
        h2,
        r1,
        r2,
      };
      for (let k = 0; k < w.length; k++) {
        w[k] = chamber.windowProfile.widthAt(zeros[startIndex + k], trial);
        cut.total += w[k];
      }
    }
    // Once a full-spectrum candidate is available, a coarser pass can
    // stop at the end of that same integer cell. A missing peak anywhere
    // in that range is a disagreement, even if another peak comes later.
    function read(cut, anchor, ceiling = chamber.score.xmax) {
      if (!cut.w) prepare(cut);
      if (cut.total < 1e-10) return null;
      const left = Math.max(
        1,
        Math.floor((Math.log(anchor + 0.5) - chamber.windowProfile.u0) / chamber.windowProfile.du) - 1,
      );
      const right = Math.min(
        chamber.windowProfile.N - 2,
        Math.ceil((Math.log(ceiling + 0.5) - chamber.windowProfile.u0) / chamber.windowProfile.du) + 1,
      );
      const w = cut.w,
        lo = left - 1,
        hi = right + 1;
      buffer.fill(0, lo, hi + 1);
      let k = 0;
      for (; k + 3 < w.length; k += 4) {
        const i = startIndex + k;
        const b0 = basis[i],
          b1 = basis[i + 1],
          b2 = basis[i + 2],
          b3 = basis[i + 3];
        const v0 = w[k],
          v1 = w[k + 1],
          v2 = w[k + 2],
          v3 = w[k + 3];
        for (let j = lo; j <= hi; j++) buffer[j] += v0 * b0[j] + v1 * b1[j] + v2 * b2[j] + v3 * b3[j];
      }
      for (; k < w.length; k++) {
        const b = basis[startIndex + k],
          v = w[k];
        for (let j = lo; j <= hi; j++) buffer[j] += v * b[j];
      }
      for (let j = left; j <= right; j++) {
        const p = chamber.crests.peakAt(buffer, j, signed, cut.area, cut.total, cut.h);
        if (p && p.bin > anchor) return p.bin <= ceiling ? p.bin : null;
      }
      return null;
    }
    // Work downwards. The first disagreement rules out that prefix and
    // every shorter one. Don't present a lone final sample as stable.
    function solve(anchor, until = Infinity) {
      if (anchor >= chamber.score.xmax || cuts.length < agreementDepth) return null;
      let job = memo.get(anchor);
      if (!job) {
        job = {
          index: cuts.length - 1,
          target: null,
          done: false,
          result: null,
        };
        memo.set(anchor, job);
      }
      if (job.done) return job.result;
      while (job.index >= 0) {
        const value = read(cuts[job.index], anchor, job.target ?? chamber.score.xmax);
        if (value === null || (job.target !== null && value !== job.target)) break;
        job.target = value;
        job.index--;
        if (job.index >= 0 && performance.now() >= until) {
          return {
            pending: true,
            progress: cuts[job.index].h,
          };
        }
      }
      job.done = true;
      const first = job.index + 1;
      if (cuts.length - first >= agreementDepth) {
        const cut = cuts[first];
        job.result = {
          target: job.target,
          required: cut.h,
          count: cut.count,
        };
      }
      return job.result;
    }
    return {
      solve,
    };
  }
  function blindMinimum(anchor, until) {
    const { low, h1, h2, r1, r2 } = chamber.windowProfile.shape;
    const key = [+chamber.windowProfile.elliptic, low, h1, h2, r1, r2].join('/');
    if (experiment?.key !== key) {
      const bank = chamber.windowProfile.elliptic ? chamber.windowProfile.eBank : chamber.windowProfile.zBank;
      experiment = {
        key,
        ...createSweep(bank, chamber.windowProfile.elliptic, chamber.windowProfile.shape),
      };
    }
    return experiment.solve(anchor, until);
  }
  function resolution(until = Infinity) {
    const anchor = cursorCell();
    const estimate = blindMinimum(anchor, until);
    const delta = (chamber.windowProfile.tau * chamber.crests.cursor) / chamber.windowProfile.shape.high,
      width = (chamber.ink.W * delta) / chamber.windowProfile.span;
    const predicted = chamber.crests.peaks.find((p) => p.bin > anchor)?.bin ?? null;
    const required = estimate?.required ?? null,
      target = estimate?.target ?? null;
    const locked = required !== null && chamber.windowProfile.shape.high >= required && predicted === target;
    return {
      anchor,
      delta,
      width,
      predicted,
      required,
      target,
      locked,
      count: estimate?.count ?? 0,
      pending: estimate?.pending ?? false,
      progress: estimate?.progress,
      visible:
        target !== null &&
        target >= chamber.windowProfile.start &&
        target <= chamber.windowProfile.start + chamber.windowProfile.span,
    };
  }
  // Freeze the spectral result before checking the independent lattice.
  // A miss gets a mark at the actual forecast, never a corrected location.
  function inspectForecast(r) {
    if (!r.locked) return 0;
    for (let j = r.anchor + 1; j <= r.predicted; j++)
      if (chamber.crests.firstDivisor(j) === j) return j === r.predicted ? 1 : -1;
    return -1;
  }
  return {
    cursorCell,
    resolution,
    inspectForecast,
  };
}

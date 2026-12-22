export function createOutcomes(chamber) {
  // Estimate differential benefit, separately for each layer. The even
  // terms represent the cost of moving in either direction.

  const models = Array.from(
    {
      length: 4,
    },
    () => ({
      w: Array(10).fill(0),
      n: 0,
      win: 0,
      loss: 0,
      effect: 0,
    }),
  );
  function basis(z, hz, q) {
    const c = Math.cos(chamber.windowProfile.tau * z),
      s = Math.sin(chamber.windowProfile.tau * z),
      h = Math.tanh(Math.log2(hz / 270));
    return [
      q,
      q * c,
      q * s,
      q * h,
      q * Math.sin(2 * chamber.windowProfile.tau * z),
      q * Math.cos(2 * chamber.windowProfile.tau * z),
      q * q,
      q * q * c,
      q * q * s,
      q * q * h,
    ];
  }
  function value(m, x) {
    return m.w.reduce((a, w, k) => a + w * x[k], 0);
  }
  function record([i, z, hz, q, base, trial, move, live]) {
    if (
      !chamber.time.running ||
      !chamber.acoustics.roomOn ||
      !chamber.skin.enabled ||
      !Number.isFinite(z + hz + base + trial + move + live) ||
      hz <= 0
    )
      return;
    const m = models[i];
    function update(offset, cost, weight) {
      if (Math.abs(offset) < 0.025) return;
      const improvement = Math.tanh((14 * (base - cost)) / (0.12 + base + cost));
      const x = basis(z, hz, offset),
        error = improvement - value(m, x);
      const gain = (0.27 * weight) / (0.5 + x.reduce((s, v) => s + v * v, 0));
      for (let k = 0; k < m.w.length; k++)
        m.w[k] = chamber.windowProfile.clamp(0.996 * m.w[k] + gain * error * x[k], -1, 1);
      m.win = 0.96 * m.win + 0.04 * Math.max(0, improvement);
      m.loss = 0.96 * m.loss + 0.04 * Math.max(0, -improvement);
    }
    update(q, trial, 1);
    update(move, live, 0.45);
    m.n = Math.min(1e9, m.n + 1);
  }
  function estimate(i, z, hz, q) {
    const m = models[i];
    return (1 - Math.exp(-m.n / 6)) * chamber.windowProfile.clamp(value(m, basis(z, hz, q)), -0.65, 0.65);
  }
  function save() {
    return models.map((m) => [m.n, m.win, m.loss, ...m.w]);
  }
  function restore(data) {
    if (
      !Array.isArray(data) ||
      data.length !== 4 ||
      !data.every(
        (r) =>
          Array.isArray(r) &&
          r.length === 13 &&
          Number.isSafeInteger(r[0]) &&
          r[0] >= 0 &&
          r[0] <= 1e9 &&
          r.slice(1).every((v) => Number.isFinite(v) && Math.abs(v) <= 1),
      )
    )
      return;
    data.forEach(([n, win, loss, ...w], i) =>
      Object.assign(models[i], {
        n,
        win,
        loss,
        w,
      }),
    );
  }
  return {
    save,
    restore,
    estimate,
    record,
    models,
  };
}

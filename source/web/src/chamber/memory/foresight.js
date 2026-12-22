export function createForesight(chamber) {
  // A short delayed training queue pairs each prediction with the regulator's
  // later intervention. Only learned coefficients survive a restart.

  const horizon = 0.22,
    width = 12;
  const paths = Array.from(
    {
      length: 4,
    },
    () => ({
      w: Array(width).fill(0),
      n: 0,
      shape: 0,
      risk: 0,
      prev: 0,
    }),
  );
  let history = [],
    last = -1,
    stamp = -1;
  function save() {
    return paths.map((p) => [p.n, ...p.w]);
  }
  function restore(data) {
    if (
      !Array.isArray(data) ||
      data.length !== 4 ||
      !data.every(
        (row) =>
          Array.isArray(row) &&
          row.length === width + 1 &&
          Number.isSafeInteger(row[0]) &&
          row[0] >= 0 &&
          row[0] <= 1e9 &&
          row.slice(1).every((x) => Number.isFinite(x) && Math.abs(x) <= 2),
      )
    )
      return;
    data.forEach(([n, ...w], i) =>
      Object.assign(paths[i], {
        n,
        w,
      }),
    );
  }
  function reset() {
    history = [];
    last = stamp = -1;
    paths.forEach((p) => (p.prev = 0));
  }
  function features(delay, hz, pressure, slope, decay) {
    const z = chamber.windowProfile.tau * hz * delay,
      c = Math.cos(z),
      s = Math.sin(z);
    return [
      1,
      pressure,
      slope,
      c,
      s,
      0.6 * Math.cos(2 * z),
      0.6 * Math.sin(2 * z),
      pressure * c,
      pressure * s,
      Math.tanh(decay - 1),
      Math.min(1, hz / 600),
      Math.min(1, delay * 14),
    ];
  }
  function predict(p, x) {
    return p.w.reduce((v, w, j) => v + w * x[j], 0);
  }
  function train(p, x, y) {
    const error = y - predict(p, x),
      rate = 0.115 / (0.8 + x.reduce((s, v) => s + v * v, 0));
    for (let j = 0; j < width; j++)
      p.w[j] = chamber.windowProfile.clamp(p.w[j] * 0.99965 + rate * error * x[j], -2, 2);
    p.n = Math.min(1e9, p.n + 1);
  }
  function step() {
    if (chamber.ink.svg || !chamber.synth.playing || !chamber.acoustics.room?.model) return;
    const now = chamber.synth.audio.currentTime;
    if (last >= 0 && now - last > 0.45) reset();
    const dt = last < 0 ? 0 : chamber.windowProfile.clamp(now - last, 0, 0.1);
    last = now;
    const enabled =
      chamber.time.running && chamber.acoustics.roomOn && chamber.skin.enabled && chamber.time.leg;
    if (!enabled) {
      history = [];
      paths.forEach((p) => (p.shape *= Math.exp(-dt / 0.4)));
      return;
    }
    if (now - stamp < 0.047) return;
    const delta = stamp < 0 ? 0.05 : chamber.windowProfile.clamp(now - stamp, 0.01, 0.13);
    stamp = now;
    const net = chamber.acoustics.room.network,
      m = chamber.acoustics.room.model;
    const next = chamber.time.queue.find((L) => L.begin <= now + horizon && L.end > now + horizon);
    const lead =
      next?.A.lead ??
      (now + horizon >= chamber.time.leg.end ? chamber.time.leg.B.lead : chamber.time.leg.A.lead);
    const hz = 110 * 2 ** ((chamber.synth.notes[lead] + chamber.interplay.layers[3].cents / 100) / 12);
    const batch = [],
      contexts = [],
      ph = m.baseDelays.map((t) => t * hz);
    while (history.length && history[0].at <= now) {
      const old = history.shift();
      if (now - old.at > 0.14) continue;
      old.x.forEach((x, i) => {
        const [level, reg, , , excess] = net.meter[i];
        const target = chamber.windowProfile.clamp(
          2.8 * (1 - reg) + 0.38 * Math.max(0, (excess ?? level * 4) - 0.65),
          0,
          1,
        );
        train(paths[i], x, target);
      });
    }
    paths.forEach((p, i) => {
      const [level, reg, g, actual, excess] = net.meter[i];
      const pressure = Math.tanh(excess ?? level * 5);
      const slope = chamber.windowProfile.clamp(((pressure - p.prev) * 0.12) / delta, -1, 1);
      p.prev = pressure;
      const base = m.baseDelays[i],
        seen = actual ?? m.delays[i];
      // Forecast the smoothed delay head at the anticipated note onset.
      const evaluate = (q) =>
        features(
          chamber.time.blend(seen, base + (0.32 * q) / chamber.acoustics.cSound, 0.65),
          hz,
          pressure,
          slope,
          m.decay,
        );
      p.hz = hz;
      const current = evaluate(p.shape);
      batch.push(current);
      const confidence = 1 - Math.exp(-p.n / 32);
      const raw = (q) => confidence * chamber.windowProfile.clamp(predict(p, evaluate(q)), 0, 1);
      const local = (q) => chamber.outcomes.estimate(i, ph[i], hz, q);
      contexts.push({
        raw,
        local,
      });
      p.risk = raw(p.shape);
    });
    chamber.council.plan(paths, contexts, ph, hz, delta);
    history.push({
      at: now + horizon,
      x: batch,
    });
  }
  function offset(i, a) {
    const p = paths[i];
    return 0.04 * p.shape * (1 + 0.4 * Math.cos((i + 2) * a + (i * chamber.ink.pi) / 2));
  }
  return {
    step,
    save,
    restore,
    reset,
    paths,
    offset,
  };
}

export function createAnticipation(chamber) {
  // A forecast belongs to the scheduled gap, never to a display frame.
  // Match cyclic phases of repeated motifs against completed observations.
  // For queued gaps the score supplies only the already known rhythm.

  const dims = [0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11];
  const history = [],
    error = [0, 0, 0, 0],
    drive = error.slice();
  let count = 0,
    bias = dims.map(() => 0),
    loss = error.slice(),
    last = 0;
  const rhythm = (L) => L.ticks / (L.ticks + 3);
  function predict(L, when) {
    if (L.forecast || L.modalPreview || !chamber.acoustics.roomOn || !chamber.skin.enabled) return;
    const input = chamber.microphone.forecast(when);
    if (!L.memoryNote && !input) return;
    const ahead = [...chamber.time.queue, L].map(rhythm),
      candidates = [];
    for (const m of L.memoryNote ? chamber.recurring.save() : []) {
      if (m.count < 2) continue;
      for (let j = 0; j < 4; j++) {
        const row = (k) => m.sig[(j + k + 32) % 4];
        let cost = 0;
        ahead.forEach((r, k) => (cost += (r - row(k - ahead.length + 1)[12]) ** 2 * 0.75));
        history.forEach((h, k) => {
          const a = row(k - history.length - ahead.length + 1);
          const weight = 0.68 ** (history.length - k - 1);
          cost += (weight * dims.reduce((sum, i) => sum + (h[i] - a[i]) ** 2, 0)) / dims.length;
        });
        candidates.push({
          cost,
          row: row(0),
          support: Math.min(4, m.count - 1),
        });
      }
    }
    if (!candidates.length) {
      // Show the upcoming modes immediately, without fabricating a memory
      // observation or enabling the learned rehearsal path prematurely.
      if (input) L.modalPreview = input;
      return;
    }
    const best = candidates.sort((a, b) => a.cost - b.cost).slice(0, 5);
    const weights = best.map((c) => Math.sqrt(c.support) * Math.exp(-25 * (c.cost - best[0].cost)));
    const sum = weights.reduce((x, y) => x + y, 0);
    const expected = dims.map((i, k) =>
      chamber.windowProfile.clamp(
        bias[k] + best.reduce((n, c, j) => n + weights[j] * c.row[i], 0) / sum,
        i >= 4 && i <= 6 ? -1 : 0,
        1,
      ),
    );
    if (input) {
      // Only the final four coordinates are modal powers. Keep the learned
      // pressure, speed and phase estimates and the prime sequence intact.
      const mix = 0.45 * Math.max(...input);
      input.forEach((power, i) => (expected[7 + i] += mix * (power - expected[7 + i])));
    }
    L.forecast = {
      expected,
      trust: chamber.windowProfile.clamp(
        Math.exp(-3 * best[0].cost) * (0.65 + 0.1 * best[0].support),
        0.16,
        1,
      ),
    };
  }
  function complete(L) {
    const r = L.interference;
    if (!r || r.mass < 0.24) {
      history.length = 0;
      error.fill(0);
      return;
    }
    const observed = r.sum.map((x) => x / r.mass);
    history.push(observed);
    if (history.length > 3) history.shift();
    if (!L.forecast) {
      error.fill(0);
      return;
    }
    const { expected, trust } = L.forecast;
    const dx = dims.map((i, k) => observed[i] - expected[k]);
    count++;
    dx.forEach((x, k) => (bias[k] = chamber.windowProfile.clamp(0.975 * bias[k] + 0.095 * x, -0.15, 0.15)));
    for (let i = 0; i < 4; i++) {
      const local = dx[7 + i],
        side = i % 2;
      loss[i] += (Math.abs(local) - loss[i]) / Math.min(16, count);
      // Signed excess in each mode, plus pressure, speed and phase error.
      const delta =
        local + 0.31 * dx[side] + 0.22 * dx[2 + side] + 0.2 * dx[4 + side] + (side ? -0.35 : 0.35) * dx[6];
      error[i] = trust * Math.tanh(delta / (0.088 + loss[i]));
    }
  }
  function step() {
    if (!chamber.synth.audio || chamber.ink.svg) return;
    const now = chamber.synth.audio.currentTime,
      g = 1 - Math.exp(-chamber.windowProfile.clamp(now - last, 0, 0.1) / 0.115);
    last = now;
    const live =
      chamber.time.running &&
      chamber.synth.playing &&
      !chamber.time.muted &&
      chamber.acoustics.roomOn &&
      chamber.skin.enabled &&
      chamber.ink.orbit &&
      chamber.ink.graph;
    // Anticipate the next 120 ms in the same four modes that drive the
    // elastic surface, rings, register, timing, answers and articulation.
    const input = live && chamber.microphone.forecast(now + 0.12);
    const peak = input ? Math.max(...input) : 0;
    drive.forEach((x, i) => {
      let target = live ? error[i] : 0;
      if (input) target = (1 - 0.5 * peak) * target + input[i] - 0.5 * peak;
      drive[i] += g * (target - x);
    });
  }
  function field(i, a) {
    return (
      (drive[i] + 0.58 * chamber.adaptation.shape[i]) *
      Math.cos((i + 2) * (a - chamber.ink.angle(chamber.crests.cursor)) + 0.67 * i)
    );
  }
  function draw(curve, axis, close = false) {
    if (
      !chamber.time.leg ||
      !chamber.windowProfile.radial ||
      !chamber.skin.enabled ||
      !chamber.acoustics.roomOn
    )
      return;
    const next = chamber.time.queue[1],
      pred = next?.forecast;
    if (!pred && !next?.modalPreview) return;
    const center = chamber.ink.angle(next.x);
    chamber.temporal.tinted(1 - chamber.temporal.epoch(), () => {
      for (let i = 0; i < (close ? 1 : 4); i++) {
        if ((i === 1 && !chamber.ink.orbit) || (i === 2 && !chamber.ink.graph)) continue;
        const power = pred ? pred.expected[7 + i] : next.modalPreview[i],
          width = 0.14 + 0.44 * power;
        const point = (u, f, spread = 0) => {
          const h = Math.sin(chamber.ink.pi * u),
            a = center + width * (2 * u - 1);
          const gap =
            h * (0.01 + spread + 0.047 * power + 0.079 * f * (drive[i] + 0.58 * chamber.adaptation.shape[i]));
          if (!i) {
            const p = curve.getPoint(0.67 + 0.24 * (u - 0.5));
            return chamber.ink.polar(a, chamber.skin.radius(a, p.x, p.y) + gap, p.y).add(axis);
          }
          return chamber.frameBody.hoop(
            i - 1,
            a,
            [0, 0.465, 0.55, 1.05][i] + gap,
            [0, -0.17, -0.065, -0.23][i],
          );
        };
        const strength = Math.min(1, Math.abs(drive[i]) + 0.6 * Math.abs(chamber.adaptation.music[i]));
        const confidence = next.sequence?.owner?.trust;
        if (confidence != null) {
          const spread = 0.033 * (1 - confidence);
          for (const s of [-1, 1])
            chamber.ink.path(
              chamber.ink.seq(28, (u) => point(u, 0, s * spread)),
              0.58,
              0.22 + 0.45 * (1 - confidence),
            );
        }
        chamber.ink.path(
          chamber.ink.seq(28, (u) => point(u, 0)),
          0.65 + 0.85 * power + 0.75 * (confidence ?? 0),
          0.35 + 0.55 * (pred?.trust ?? power),
        );
        chamber.ink.path(
          chamber.ink.seq(28, (u) => point(u, 1)),
          0.6 + 1.65 * strength,
          0.72,
        );
        const ribs = 3 + Math.round(18 * strength);
        for (let j = 1; j < ribs; j++) chamber.ink.path([point(j / ribs, 0), point(j / ribs, 1)], 0.58, 0.72);
      }
    });
  }
  function reset() {
    history.length = 0;
    error.fill(0);
    drive.fill(0);
  }
  function restore(s) {
    reset();
    const vector = (a, n, min, max) =>
      Array.isArray(a) && a.length === n && a.every((x) => Number.isFinite(x) && x >= min && x <= max);
    if (
      !s ||
      !Number.isSafeInteger(s.count) ||
      s.count < 0 ||
      s.count > 1e12 ||
      !vector(s.bias, 11, -0.15, 0.15) ||
      !vector(s.loss, 4, 0, 1)
    )
      return;
    count = s.count;
    bias = s.bias.slice();
    loss = s.loss.slice();
  }
  return {
    predict,
    complete,
    step,
    drive,
    field,
    draw,
    reset,
    restore,
    save: () => ({
      count,
      bias,
      loss,
    }),
  };
}

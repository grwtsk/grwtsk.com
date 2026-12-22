export function createRecurring(chamber) {
  // Four completed, non-overlapping gaps make one observation. Only a
  // second observation may introduce a phrase into the silent trials.

  let bank = [],
    window4 = [],
    clock = 0;
  const round = (x) => Math.round(x * 10000) / 10000;
  function listen(L) {
    if (
      !L?.memoryNote ||
      !chamber.synth.playing ||
      chamber.time.muted ||
      L.elapsed < 0.05 ||
      L.elapsed > 0.97
    )
      return;
    const [a, b] = chamber.beats.streams();
    if (!a || Math.min(a.level, b.level) < 0.015) return;
    const frame = [
      a.level,
      b.level,
      a.speed,
      b.speed,
      a.value,
      b.value,
      a.value * b.value,
      chamber.transport.amplitude(L.elapsed, L),
      ...chamber.beats.modes.map((m) => m.power),
    ];
    const r = (L.interference ??= {
      mass: 0,
      last: 0,
      sum: frame.map(() => 0),
    });
    const dt = chamber.windowProfile.clamp(L.elapsed - r.last, 0, 0.2);
    r.last = L.elapsed;
    r.mass += dt;
    frame.forEach((v, k) => (r.sum[k] += dt * chamber.windowProfile.clamp(v, -1, 1)));
  }
  function complete(L, n) {
    clock = n;
    bank = bank.filter((m) => n - m.last < 120 + 40 * Math.min(6, m.count));
    const r = L.interference;
    if (!r || r.mass < 0.24) {
      window4 = [];
      return;
    }
    window4.push({
      row: [...r.sum.map((x) => round(x / r.mass)), round(L.ticks / (L.ticks + 3))],
      root: L.A.lead,
    });
    if (window4.length < 4) return;
    const sig = window4.map((v) => v.row),
      root = window4[0].root;
    window4 = [];
    let best = 0.128,
      m = null;
    for (const candidate of bank) {
      let total = 0;
      sig.forEach((row, j) =>
        row.forEach((x, k) => {
          const d = x - candidate.sig[j][k],
            prev = j ? sig[j - 1][k] - candidate.sig[j - 1][k] : d;
          total +=
            (d * d + 0.35 * (d - prev) ** 2) * (k === 12 ? 3 : k === 6 ? 3 : k === 2 || k === 3 ? 1.6 : 1);
        }),
      );
      const dist = Math.sqrt(total / 52);
      if (dist < best) {
        best = dist;
        m = candidate;
      }
    }
    if (!m) {
      if (bank.length >= 8) {
        const score = (q) => (1 + Math.min(5, q.count)) * 2 ** ((q.last - n) / 55);
        const weak = bank.reduce((a, b) => (score(a) < score(b) ? a : b));
        if (score(weak) > 1.25) return;
        bank.splice(bank.indexOf(weak), 1);
      }
      bank.push({
        sig,
        root,
        last: n,
        count: 1,
        used: 0,
      });
      return;
    }
    m.last = n;
    m.count++;
    const old = m.sig;
    m.sig = sig.map((row, j) => row.map((x, k) => round(chamber.time.blend(old[j][k], x, 0.28))));
    const tonic = chamber.windowProfile.clamp(m.root, 4, 12);
    // Relative speed and pressure set intervals. Phase agreement pulls
    // answers together. Alternating crests shape articulation.
    m.phrase = m.sig.map(([p, f, a, b, u, v, c, e, s, d, r, l, rhythm], j) => {
      const drift = sig[j][3] - old[j][3] - sig[j][2] + old[j][2];
      const bend = chamber.windowProfile.clamp(
        Math.round(5 * (b - a) + 4 * (f - p) + 3 * (v - u) + 2 * drift),
        -4,
        4,
      );
      const pitch = tonic + bend;
      return {
        pitch,
        answer: chamber.windowProfile.clamp(pitch + Math.round(3 + 4 * (r - s) - 6 * c), 1, 19),
        beat: round(
          chamber.windowProfile.clamp(
            1 + 0.55 * (rhythm - 0.5) + 0.45 * (a - b) + 0.32 * (d - l),
            0.66,
            1.35,
          ),
        ),
        gate: round(chamber.windowProfile.clamp(0.29 - 0.15 * l + 0.1 * u, 0.07, 0.42)),
        accent: round(chamber.windowProfile.clamp(0.62 + 0.39 * e + 0.24 * d + 0.16 * c, 0.56, 1.15)),
      };
    });
    if (m.phrase.every((v) => v.pitch === m.phrase[0].pitch))
      m.phrase[2].pitch += m.sig[2][3] > m.sig[2][2] ? 2 : -2;
    // Resample the cyclic contour at the planner's six waypoints.
    m.track = Array.from(
      {
        length: 6,
      },
      (_, j) => {
        const t = (j * 4) / 6,
          k = Math.floor(t),
          row = m.sig[k].map((x, i) =>
            chamber.time.blend(x, m.sig[(k + 1) % 4][i], chamber.time.ease(t - k)),
          );
        return row.slice(8, 12).map((power, i) => {
          const sign = i % 2 ? 1 : -1;
          const shape =
            sign * (row[1] - row[0] + 0.48 * (row[3] - row[2])) +
            row[4 + (i % 2)] +
            0.6 * row[6] +
            power -
            0.35;
          return round(0.6 * Math.tanh(shape));
        });
      },
    );
  }
  function seed() {
    const m = bank
      .filter((m) => m.count > 1 && m.used < m.count)
      .sort((a, b) => a.used - b.used || b.last - a.last)[0];
    if (m) m.used = m.count;
    return m;
  }
  function render() {
    if (!chamber.windowProfile.radial) return;
    bank.forEach((m, k) => {
      if (!m.track) return;
      const alpha = 0.8 * 2 ** ((m.last - clock) / 100),
        a = (chamber.windowProfile.tau * k) / 8 + 0.06;
      chamber.temporal.tinted(m.last - clock - 1 - chamber.temporal.epoch(), () => {
        const point = (j, i) =>
          chamber.ink.rimPoint(
            a + 0.125 * j,
            1.225 + 0.009 * i + 0.039 * m.track[j][i],
            -0.21 + 0.07 * m.track[j][i] + 0.005 * (m.phrase[j % 4].pitch - m.root),
          );
        for (let i = 0; i < 4; i++)
          chamber.ink.path(
            m.track.map((_, j) => point(j, i)),
            0.46 + 0.14 * Math.min(6, m.count),
            alpha,
          );
        for (let j = 0; j < 6; j++)
          chamber.ink.path(
            [0, 1, 2, 3].map((i) => point(j, i)),
            0.53,
            alpha,
          );
      });
    });
  }
  function restore(list, n) {
    clock = n;
    window4 = [];
    const matrix = (x, h, w, max) =>
      Array.isArray(x) &&
      x.length === h &&
      x.every(
        (row) =>
          Array.isArray(row) &&
          row.length === w &&
          row.every((v) => Number.isFinite(v) && Math.abs(v) <= max),
      );
    const int = (x, l, h) => Number.isSafeInteger(x) && x >= l && x <= h;
    bank = Array.isArray(list)
      ? list
          .slice(0, 8)
          .filter(
            (m) =>
              m &&
              int(m.root, 0, 20) &&
              int(m.last, 0, n) &&
              int(m.count, 1, n) &&
              int(m.used, 0, m.count) &&
              matrix(m.sig, 4, 13, 1) &&
              (m.count === 1
                ? !m.track && !m.phrase
                : chamber.duets.valid(m.phrase) && matrix(m.track, 6, 4, 0.61)),
          )
      : [];
  }
  return {
    listen,
    complete,
    seed,
    render,
    restore,
    reset() {
      window4 = [];
    },
    save: () => bank,
  };
}

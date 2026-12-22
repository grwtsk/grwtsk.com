export function createJourneys(chamber) {
  // Six movements, four simultaneous radial offsets. Reverse and mirror
  // travelling waves so visiting the same shapes in a different order matters.
  function routeBook() {
    return Array.from(
      {
        length: 16,
      },
      (_, id) =>
        Array.from(
          {
            length: 6,
          },
          (_, gap) =>
            Array.from(
              {
                length: 4,
              },
              (_, i) => {
                const t = (id & 1 ? 5 - gap : gap) / 6,
                  phase = (id >> 2) / 4;
                return (id & 2 ? 0.52 : 0.29) * Math.cos(2 * Math.PI * (t + phase + i / 4 + 0.06));
              },
            ),
        ),
    );
  }
  const book = routeBook(),
    memory = book.map(() => [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  let cursor = 0,
    live = null,
    choice = -1;
  function assess(legs) {
    if (legs.length !== 6) return null;
    const scores = legs.map((x) => chamber.rehearsal.judge(x));
    if (scores.some((x) => !x)) return null;
    const dynamics = (x) => x.reduce((a, b) => a + b, 0) / x.length;
    const summary = chamber.rehearsal.judge({
      before: legs.flatMap((l) => l.before),
      after: legs.flatMap((l) => l.after),
      reference: legs.map((l) => dynamics(l.reference)),
      variant: legs.map((l) => dynamics(l.variant)),
    });
    if (!summary) return null;
    const values = scores.map((s) => s.score);
    const late = dynamics(values.slice(-2));
    const detail = Math.min(summary.detail, ...scores.map((s) => s.detail));
    const worst = Math.min(...values);
    const total = 0.39 * dynamics(values) + 0.26 * late + 0.2 * summary.score + 0.15 * worst;
    // An impressive opening must not conceal a late ringing tail.
    const score = Math.min(total, detail < 0.68 || late < -0.08 || worst < -0.55 ? -0.12 : 1);
    return [score, detail, late, ...values];
  }
  function accept(packet) {
    if (!chamber.time.running || !chamber.acoustics.roomOn || !chamber.skin.enabled) return;
    if (packet.done) {
      cursor = (packet.id + 1) % 16;
      const observed = assess(packet.done);
      if (!observed || !observed.every(Number.isFinite)) return;
      const row = memory[packet.id],
        f = 1 / Math.min(8, ++row[0]);
      observed.forEach((x, k) => (row[k + 1] += f * (x - row[k + 1])));
      chamber.evolution.breed();
    } else {
      live = packet;
      if (!live.step) {
        choice = -1;
        let best = 0.008;
        memory.forEach(([n, score, detail, late], i) => {
          const v = score * detail * (1 - Math.exp(-n / 2));
          if (v > best && late >= 0) {
            best = v;
            choice = i;
          }
        });
      }
    }
  }
  function guide() {
    if (
      choice < 0 ||
      !live ||
      !chamber.time.leg ||
      chamber.time.leg.begin !== live.begin ||
      !chamber.skin.enabled ||
      !chamber.acoustics.roomOn
    )
      return null;
    const row = memory[choice],
      s = live.step;
    const f = 1 - Math.exp(-row[0] / 2);
    return {
      target: book[choice][s],
      weight: f * chamber.windowProfile.clamp(row[1] + 0.22 * row[4 + s], 0, 0.6),
    };
  }
  function save() {
    return [cursor, ...memory.map((r) => r.slice())];
  }
  function restore(x) {
    if (
      !Array.isArray(x) ||
      x.length !== 17 ||
      !Number.isInteger(x[0]) ||
      x[0] < 0 ||
      x[0] > 15 ||
      !x
        .slice(1)
        .every(
          (r) =>
            Array.isArray(r) &&
            r.length === 10 &&
            Number.isSafeInteger(r[0]) &&
            r[0] >= 0 &&
            r[0] < 1e10 &&
            r.slice(1).every((x) => Number.isFinite(x) && Math.abs(x) <= 1.00001),
        )
    )
      return;
    cursor = x[0];
    x.slice(1).forEach((r, i) => (memory[i] = r.slice()));
  }
  return {
    guide,
    accept,
    assess,
    save,
    restore,
    book,
    memory,
    get chosen() {
      return choice;
    },
    get live() {
      return live;
    },
    get cursor() {
      return cursor;
    },
  };
}

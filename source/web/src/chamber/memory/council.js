export function createCouncil(chamber) {
  // One row for each changed path, one column for each receiving path.
  // The two inaudible copies hear the same excitation and use the same
  // starting state. Their four separate scores retain costs to neighbours.

  const matrix = Array.from(
    {
      length: 16,
    },
    () => ({
      w: Array(12).fill(0),
      n: 0,
      link: 0,
      proposed: 0,
    }),
  );
  function basis(a, b, h, q) {
    const x = chamber.windowProfile.tau * a,
      d = chamber.windowProfile.tau * (a - b),
      y = chamber.windowProfile.tau * b;
    return [
      q,
      q * Math.cos(x),
      q * Math.sin(x),
      q * Math.cos(d),
      q * Math.sin(d),
      q * Math.cos(y),
      q * Math.sin(y),
      q * Math.tanh(Math.log2(h / 270)),
      q * q,
      q * q * Math.cos(x),
      q * q * Math.cos(d),
      q * q * Math.sin(d),
    ];
  }
  function dot(w, x) {
    let v = 0;
    for (let k = 0; k < w.length; k++) v += w[k] * x[k];
    return v;
  }
  function observe([i, z, h, q, base, trial, move, live, phases, control, changed, played]) {
    if (!chamber.time.running || !chamber.acoustics.roomOn || !chamber.skin.enabled || !phases || h <= 0)
      return;
    for (let j = 0; j < 4; j++) {
      const r = matrix[4 * i + j];
      function learn(step, result, rate) {
        if (Math.abs(step) < 0.02 || !Number.isFinite(result + step + control[j] + z + phases[j] + h)) return;
        const x = basis(z, phases[j], h, step);
        const y = Math.tanh((12 * (control[j] - result)) / (0.12 + control[j] + result));
        const d = ((y - dot(r.w, x)) * rate) / (0.55 + dot(x, x));
        for (let k = 0; k < x.length; k++)
          r.w[k] = chamber.windowProfile.clamp(0.997 * r.w[k] + d * x[k], -1, 1);
      }
      learn(q, changed[j], 0.3);
      learn(move, played[j], 0.1);
      r.n = Math.min(1e9, r.n + 1);
    }
  }
  function benefit(i, j, ph, h, q) {
    const r = matrix[i * 4 + j],
      x = basis(ph[i], ph[j], h, q);
    return (1 - Math.exp(-r.n / 9)) * chamber.windowProfile.clamp(dot(r.w, x), -0.65, 0.65);
  }
  // Score the entire vector at once. Penalize the worst remaining
  // resonance and any increase above a receiver's hold prediction.
  function choose(rows, hold) {
    let score = Infinity,
      choice;
    const table = chamber.rehearsal.values(),
      importance = Math.min(0.28, 0.65 * Math.max(...hold));
    for (const a of rows[0])
      for (const b of rows[1])
        for (const c of rows[2])
          for (const d of rows[3]) {
            let total = a.cost + b.cost + c.cost + d.cost,
              worst = 0;
            for (let j = 0; j < 4; j++) {
              const risk = Math.max(0, hold[j] - a.help[j] - b.help[j] - c.help[j] - d.help[j]);
              const increase = Math.max(0, risk - hold[j]);
              total += risk * risk + 0.12 * risk + 2.4 * increase * increase + 0.35 * increase;
              worst = Math.max(worst, risk);
            }
            total += 2.2 * worst * worst;
            const benefit = chamber.rehearsal.credit(table, a.q, b.q, c.q, d.q);
            // A good history may break ties, never reward a higher worst risk.
            if (benefit < 0 || worst <= Math.max(hold[0], hold[1], hold[2], hold[3]))
              total -= importance * benefit;
            if (worst <= Math.max(hold[0], hold[1], hold[2], hold[3]) + 0.00001)
              total += (a.continuity || 0) + (b.continuity || 0) + (c.continuity || 0) + (d.continuity || 0);
            if (total < score) {
              score = total;
              choice = [a, b, c, d];
            }
          }
    return choice;
  }
  function plan(paths, contexts, ph, h, dt) {
    const hold = paths.map((p) => p.risk),
      guide = chamber.duets.guide() || chamber.journeys.guide();
    const scope = chamber.windowProfile.clamp(
      (Math.max(...hold) - 0.018) * 3.8,
      chamber.time.leg?.duet && guide?.target?.length === 4 ? 0.72 : 0,
      1,
    );
    const rows = paths.map((p, i) => {
      const { raw, local } = contexts[i];
      const qs = [0, p.shape];
      for (let k = -3; k <= 3; k++) if (k) qs.push((scope * k) / 3);
      if (guide) qs.push(guide.target[i] * scope);
      return qs.map((q) => {
        const help = paths.map((other, j) => {
          const delta = benefit(i, j, ph, h, q) - benefit(i, j, ph, h, p.shape);
          if (i !== j) return 0.26 * delta;
          return raw(p.shape) - raw(q) + 0.15 * (local(q) - local(p.shape)) + 0.21 * delta;
        });
        const continuity = guide
          ? 0.32 * guide.weight * ((q - guide.target[i] * scope) ** 2 - (guide.target[i] * scope) ** 2)
          : 0;
        return {
          q,
          help,
          cost: 0.018 * q * q + 0.027 * (q - p.shape) ** 2,
          continuity,
        };
      });
    });
    const group = choose(rows, hold);
    // Use a common interpolation fraction to keep compensating moves in step.
    const span = Math.max(0.001, ...group.map((a, i) => Math.abs(a.q - paths[i].shape)));
    const fraction = Math.min(1 - Math.exp(-dt / 0.24), (dt * 1.9) / span);
    group.forEach(({ q, help }, i) => {
      const p = paths[i];
      chamber.outcomes.models[i].effect = help[i];
      p.shape += fraction * (q - p.shape);
      for (let j = 0; j < 4; j++) {
        const r = matrix[4 * i + j];
        r.proposed = help[j];
        r.link += fraction * (benefit(i, j, ph, h, p.shape) - r.link);
      }
    });
  }
  function save() {
    return matrix.map((r) => [r.n, ...r.w]);
  }
  function restore(data) {
    if (
      !Array.isArray(data) ||
      data.length !== 16 ||
      !data.every(
        (row) =>
          Array.isArray(row) &&
          row.length === 13 &&
          Number.isSafeInteger(row[0]) &&
          row[0] >= 0 &&
          row[0] <= 1e9 &&
          row.slice(1).every((x) => Number.isFinite(x) && Math.abs(x) <= 1),
      )
    )
      return;
    data.forEach(([n, ...w], i) =>
      Object.assign(matrix[i], {
        n,
        w,
      }),
    );
  }
  return {
    matrix,
    observe,
    benefit,
    plan,
    choose,
    save,
    restore,
  };
}

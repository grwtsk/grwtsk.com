export function createReturns(chamber) {
  // In the transfer view the four return paths meet under the chamber.
  // Orbit width follows stored energy, and each crossing follows the actual
  // gain left after regulation. The paths stay in object coordinates.
  function drawReturns() {
    if (
      !chamber.ink.solo ||
      !chamber.windowProfile.radial ||
      !chamber.acoustics.roomOn ||
      !chamber.acoustics.room?.network
    )
      return;
    const meter = chamber.acoustics.room.network.meter;
    const points = meter.map(([level, reg, g], i) => {
      const a = (i * chamber.ink.pi) / 2 + chamber.ink.pi / 4,
        r = 0.32 + 0.052 * reg + chamber.foresight.offset(i, a);
      const q = chamber.ink.rimPoint(a, r, -0.365);
      const e = Math.tanh(level * 6);
      const contour = (t) => chamber.ink.rimPoint(a + (t - 0.5) * 1.37, r, -0.365);
      chamber.ink.path(chamber.ink.seq(28, contour), 0.58 + e * 2.35, 0.8);
      for (let h = 1; h <= 4; h++) {
        const opacity = chamber.windowProfile.clamp(e * 5 - h, 0, 1);
        if (opacity > 0)
          chamber.ink.path(
            chamber.ink.seq(28, (t) =>
              chamber.ink.rimPoint(
                a + (t - 0.5) * 1.37,
                r + 0.008 * h * Math.sin(chamber.ink.pi * t),
                -0.365,
              ),
            ),
            0.55,
            opacity,
          );
      }
      const learned = chamber.outcomes.models[i];
      const strength = Math.tanh(6 * learned.win);
      if (strength > 0.01) {
        const arc = (t) =>
          chamber.ink.rimPoint(
            a + (t - 0.5) * 1.37,
            r - 0.065 * strength * Math.sin(chamber.ink.pi * t),
            -0.365 - 0.032 * Math.sin(t * chamber.ink.pi),
          );
        chamber.ink.path(chamber.ink.seq(30, arc), 0.7 + 1.6 * strength, 0.8);
        const ribs = 2 + Math.round(24 * strength);
        for (let j = 1; j < ribs; j++) chamber.ink.path([arc(j / ribs), contour(j / ribs)], 0.55, 0.72);
      }
      const move = chamber.foresight.paths[i].shape;
      if (Math.abs(move) > 0.012) {
        const edge = (t) =>
          chamber.ink.rimPoint(
            a + (t - 0.5) * 1.37,
            r + 0.12 * move * Math.sin(chamber.ink.pi * t),
            -0.365 + 0.08 * Math.sin(chamber.ink.pi * t) * Math.abs(move),
          );
        chamber.temporal.tinted(0.22 / (chamber.time.leg?.duration || 0.5), () =>
          chamber.ink.path(chamber.ink.seq(28, edge), 1.2 + 3 * Math.max(0, learned.effect), 0.85),
        );
        for (let j = 1; j < 16; j++) chamber.ink.path([edge(j / 16), contour(j / 16)], 0.6, 0.7);
      }
      return q;
    });
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < i; j++) {
        const k = Math.sqrt(meter[i][2] * meter[j][2]);
        const bend = (t) => {
          const q = points[i].clone().lerp(points[j], t);
          q.y += Math.sin(t * chamber.ink.pi) * (0.045 + 0.13 * k);
          return q;
        };
        chamber.ink.path(chamber.ink.seq(20, bend), 0.35 + 0.95 * k, 0.22 + 0.44 * k);
        const side = points[j]
          .clone()
          .sub(points[i])
          .normalize()
          .cross(new chamber.ink.V(0, 1, 0));
        for (const dir of [1, -1]) {
          const edge = chamber.council.matrix[dir === 1 ? 4 * i + j : 4 * j + i];
          const strength = Math.tanh(48 * Math.abs(edge.link) + 22 * Math.abs(edge.proposed));
          if (strength < 0.025) continue;
          const arc = (t) => {
            const p = bend(dir === 1 ? t : 1 - t);
            const s = Math.sin(chamber.ink.pi * t);
            p.y += s * 0.046 * Math.sign(edge.link || edge.proposed) * strength;
            return p.addScaledVector(side, dir * s * (0.016 + 0.038 * strength));
          };
          chamber.ink.path(chamber.ink.seq(20, arc), 0.55 + 1.55 * strength, 0.22 + 0.76 * strength);
          const count = 2 + Math.round(strength * 14);
          for (let u = 1; u < count; u++) {
            const t = u / count;
            chamber.ink.path([bend(dir === 1 ? t : 1 - t), arc(t)], 0.5, 0.25 + 0.62 * strength);
          }
          const t = (chamber.time.motion.turn * 2.4 + 0.13 * i + 0.19 * j) % 1;
          chamber.ink.dot(arc(t), 0.8 + strength * 1.9, edge.link >= 0);
        }
      }
    // A fine closed contour traces the latest silent four-way trial.
    const take = chamber.rehearsal.last;
    if (take) {
      const ring = (t) => {
        const j = Math.min(3, Math.floor(t * 4)),
          u = t * 4 - j;
        const lift = (k) => (take.id & (1 << (k % 4)) ? 1 : -1) * (take.id < 16 ? 0.029 : 0.055);
        const a = chamber.ink.pi / 4 + t * chamber.windowProfile.tau;
        const shift = chamber.time.blend(lift(j), lift(j + 1), chamber.time.ease(u));
        return chamber.ink.rimPoint(a, 0.235 + shift, -0.32 + 0.035 * Math.sin(4 * a) * take.detail);
      };
      chamber.temporal.tinted(-0.36 / (chamber.time.leg?.duration || 0.5) - chamber.temporal.epoch(), () =>
        chamber.ink.path(
          chamber.ink.seq(80, ring),
          0.6 + 2 * Math.max(0, take.score),
          0.44 + 0.47 * take.detail,
        ),
      );
      for (let i = 0; i < 4; i++) chamber.ink.path([ring(i / 4), points[i]], 0.55, 0.6);
    }
    const trial = chamber.journeys.live;
    if (trial && chamber.time.leg && trial.begin === chamber.time.leg.begin) {
      const track = chamber.journeys.book[trial.id],
        score = chamber.journeys.memory[trial.id];
      const curve = (k, s) => {
        const j = Math.min(4, Math.floor(s)),
          t = chamber.time.ease(s - j);
        const r = 0.426 + 0.062 * chamber.time.blend(track[j][k], track[j + 1][k], t);
        return chamber.ink.rimPoint(
          chamber.ink.pi / 4 + (k * chamber.ink.pi) / 2 + 0.52 * (s / 5 - 0.5),
          r,
          -0.4 + 0.045 * s,
        );
      };
      for (let k = 0; k < 4; k++) {
        for (let s = 0; s < 5; s++)
          chamber.temporal.tinted(s + 0.5 - trial.step - chamber.temporal.epoch(), () =>
            chamber.ink.path(
              chamber.ink.seq(9, (t) => curve(k, s + t)),
              1.25 + 1.8 * Math.max(0, score[1]),
              0.95,
            ),
          );
        for (let j = 0; j < 6; j++) {
          const p = curve(k, j);
          chamber.ink.path(
            [p, curve((k + 1) % 4, j)],
            j === trial.step ? 1.25 : 0.45,
            j === trial.step ? 0.9 : 0.25,
          );
          if (j === trial.step) chamber.ink.dot(p, 2.6, false);
        }
      }
    }
    const child = chamber.evolution.trial;
    if (child && chamber.evolution.step >= 0) {
      const step = chamber.evolution.step % 6;
      for (let k = 0; k < 4; k++) {
        const point = (row, t) => {
          const j = Math.min(4, Math.floor(t)),
            v = chamber.time.blend(row[j][k], row[j + 1][k], chamber.time.ease(t - j));
          return chamber.ink.rimPoint(
            chamber.ink.pi / 4 + (k * chamber.ink.pi) / 2 + (t / 5 - 0.5) * 1.32,
            0.63 + 0.15 * v,
            -0.26 + 0.024 * t,
          );
        };
        const childAt = (t) => point(child.track, t);
        for (let j = 0; j < 5; j++)
          chamber.temporal.tinted(j + 0.5 - step - chamber.temporal.epoch(), () =>
            chamber.ink.path(
              chamber.ink.seq(10, (t) => childAt(j + t)),
              1.85,
              0.95,
            ),
          );
        for (let side = 0; side < 2; side++) {
          const parent = chamber.journeys.book[child.parents[side]],
            lo = side ? child.cut - 0.5 : 0,
            hi = side ? 5 : child.cut - 0.5;
          for (let j = 0; j < 8; j++)
            chamber.temporal.tinted(
              -6 + chamber.time.blend(lo, hi, (j + 0.5) / 8) - step - chamber.temporal.epoch(),
              () =>
                chamber.ink.path(
                  chamber.ink.seq(4, (t) => point(parent, chamber.time.blend(lo, hi, (j + t) / 8))),
                  1.2,
                  0.83,
                ),
            );
          for (let j = 0; j <= 10; j++) {
            const u = chamber.time.blend(lo, hi, j / 10);
            chamber.ink.path([point(parent, u), childAt(u)], 0.52, 0.55);
          }
        }
        chamber.ink.dot(childAt(step), 3.3, chamber.evolution.step >= 6);
        if (k === child.layer) chamber.ink.dot(childAt(child.pivot), 4.2, false);
      }
    }
    const pair = chamber.time.leg?.duet,
      melody = pair?.pair.phrase || child?.phrase;
    if (melody && (pair || chamber.evolution.step >= 0)) {
      const track = pair?.pair.track || child.track,
        beat = pair?.step ?? chamber.evolution.step;
      const node = (j) => {
        const v = melody[j % 4],
          a = (chamber.windowProfile.tau * j) / 12 + chamber.ink.pi / 4;
        return chamber.ink.rimPoint(a, 0.768 + 0.014 * (v.pitch - 7), -0.18 + 0.2 * track[j % 6][j % 4]);
      };
      for (let j = 0; j < 12; j++) {
        const p = node(j),
          v = melody[j % 4];
        chamber.temporal.tinted(j - beat - chamber.temporal.epoch(), () => {
          chamber.ink.path([p, node((j + 1) % 12)], 0.9 + v.accent * 0.95, 0.92);
          chamber.ink.path([p, node((j + 4) % 12)], 0.5, 0.28);
          chamber.ink.dot(p, j === beat ? 4.7 : 1.8 * v.accent, j !== beat);
        });
      }
    }
    points.forEach((q, i) => chamber.ink.dot(q, 1.6 + 3.2 * Math.tanh(meter[i][0] * 6), false));
  }
  return {
    drawReturns,
  };
}

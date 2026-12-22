export function createExchange(chamber) {
  // Local vibration, measured in the normalized coordinates of the elastic model.
  // Reject static strain before estimating phase in the displacement/velocity plane.
  function vibration() {
    return {
      mean: 0,
      x: 0,
      y: 0,
      energy: 0,
      phase: 0,
      turn: 0,
      init: false,
    };
  }
  function sense(o, x, v, dt) {
    if (!o.init) {
      o.mean = x;
      o.init = true;
    }
    o.mean += (x - o.mean) * (1 - Math.exp(-dt / 0.32));
    o.x = x - o.mean;
    o.y = -v / 18;
    const phase = Math.atan2(o.y, o.x),
      d = phase - o.phase;
    o.turn = Math.atan2(Math.sin(d), Math.cos(d));
    o.phase = phase;
    const e = o.x * o.x + o.y * o.y;
    o.energy += (e - o.energy) * (1 - Math.exp(-dt / 0.12));
  }
  function transfer() {
    return {
      time: 0,
      rotation: 0,
      c: 0,
      s: 0,
      w: 0,
      lock: 0,
      overlap: 0,
      power: 0,
      activity: 0,
      coupled: 0,
      travel: 0,
    };
  }
  function measureTransfer(r, a, b, p, dt) {
    const aa = a.x * a.x + a.y * a.y,
      bb = b.x * b.x + b.y * b.y;
    const valid = Math.min(aa, bb) > 0.00045;
    const d = a.phase - b.phase,
      cos = Math.cos(d),
      sin = Math.sin(d);
    const k = 1 - Math.exp(-dt / 0.52);
    r.c += (+valid * cos - r.c) * k;
    r.s += (+valid * sin - r.s) * k;
    r.w += (+valid - r.w) * k;
    r.time = valid ? r.time + dt : Math.max(0, r.time - 2 * dt);
    r.rotation = valid
      ? Math.min(chamber.windowProfile.tau * 4, r.rotation + Math.min(a.turn, b.turn))
      : Math.max(0, r.rotation - 10 * dt);
    const plv = Math.hypot(r.c, r.s) / Math.max(0.00001, r.w);
    const steady = r.time > 0.68 && r.w > 0.6 && r.rotation > chamber.windowProfile.tau * 1.65;
    const quick = 1 - Math.exp(-dt / 0.078);
    r.lock +=
      ((steady ? chamber.windowProfile.clamp((plv - 0.72) / 0.24, 0, 1) : 0) - r.lock) *
      (1 - Math.exp(-dt / 0.16));
    // Signed cross term of the sum relative to the two individual energies.
    r.overlap += ((2 * (a.x * b.x + a.y * b.y)) / (0.002 + aa + bb) - r.overlap) * quick;
    r.power += (p - r.power) * quick;
    r.activity += (Math.abs(p) - r.activity) * (1 - Math.exp(-dt / 0.21));
    const shared = Math.sqrt(a.energy * b.energy);
    r.coupled = Math.tanh(7 * Math.sqrt(shared)) * Math.tanh(r.activity / 26);
    const speed = Math.tanh(r.power / 22);
    r.travel = (r.travel + dt * speed * 1.35 + 1) % 1;
  }
  const n = 12,
    pairs = [
      [0, 1],
      [1, 2],
      [2, 3],
      [0, 2],
      [0, 3],
    ];
  const data = Array.from(
    {
      length: n,
    },
    (_, j) => ({
      a: (j * chamber.windowProfile.tau) / n,
      osc: Array.from(
        {
          length: 6,
        },
        vibration,
      ),
      paths: pairs.map(transfer),
    }),
  );
  let last = null;
  function step() {
    if (!chamber.synth.playing || chamber.ink.svg) return;
    const now = chamber.synth.audio.currentTime,
      dt = last === null ? 0 : Math.min(0.1, now - last);
    last = now;
    if (dt <= 0) return;
    for (const { a, osc, paths } of data) {
      const nodes = [];
      for (let l = 0; l < 3; l++) {
        const wall = chamber.skin.vibrationAt(a, l),
          node = chamber.frameBody.vibrationAt(a, l);
        sense(osc[l], wall.x, wall.v, dt);
        sense(osc[3 + l], node.x, node.v, dt);
        nodes.push(node);
      }
      pairs.forEach(([i, j], k) => {
        const right = nodes[j - 1],
          left = nodes[i - 1];
        // Pressure work on an outer hoop, or spring flux with potential
        // energy split equally between the two connected masses.
        const p = i === 0 ? right.force * right.v : 95 * (left.x - right.x) * (left.v + right.v) * 0.5;
        measureTransfer(paths[k], osc[i === 0 ? j - 1 : i + 2], osc[j + 2], p, dt);
      });
    }
  }
  function strength(layer, a) {
    const t = ((((a / chamber.windowProfile.tau) % 1) + 1) % 1) * n,
      i = Math.floor(t);
    const get = (j) => Math.tanh(3.3 * Math.sqrt(data[j % n].osc[layer + 2].energy));
    return chamber.time.blend(get(i), get(i + 1), t - i);
  }
  function render(rows, axis, az, kick, reply) {
    if (!chamber.pressure.field3D.steps || !chamber.windowProfile.radial) return;
    const visible = [true, chamber.ink.orbit, chamber.ink.graph, true];
    const anchor = (layer, a, target) => {
      if (layer === 0) {
        const y = chamber.time.blend(rows[0].y, rows.at(-1).y, ([2, 5, 8][target - 1] + 0.5) / 11);
        let i = 1;
        while (i < rows.length - 1 && rows[i].y < y) i++;
        const l = rows[i - 1],
          r = rows[i],
          x = chamber.time.blend(l.x, r.x, (y - l.y) / Math.max(0.00001, r.y - l.y));
        return chamber.ink.polar(a, chamber.skin.radius(a, x, y), y).add(axis);
      }
      if (layer === 1) return chamber.frameBody.hoop(0, a, 0.465 + 0.025 * kick, -0.17 + 0.052 * kick);
      if (layer === 2) return chamber.frameBody.hoop(1, a, 0.55, -0.065 + 0.12 * reply);
      return chamber.frameBody.hoop(2, a, 1.05, -0.23);
    };
    // Lattice bands on the three receiving rings. The number of
    // visible strands tracks local oscillation energy.
    for (let l = 1; l <= 3; l++)
      if (visible[l]) {
        for (let j = 0; j < n; j++) {
          const a = (j * chamber.windowProfile.tau) / n,
            r = strength(l, a);
          if (r < 0.035) continue;
          function rail(t, h) {
            const theta = a + ((t - 0.5) * chamber.windowProfile.tau) / n;
            const q = anchor(l, theta);
            return q.add(chamber.ink.polar(theta, 0.009 * h, 0.012 * h));
          }
          const main = chamber.ink.seq(9, (t) => rail(t, 0));
          chamber.ink.path(main, 0.6 + 2.6 * r, 0.45 + 0.55 * r);
          for (let h = 1; h <= 3; h++) {
            const mix = chamber.windowProfile.clamp((r - 0.18 * h) * 5, 0, 1);
            if (mix > 0.025)
              for (const sign of [-1, 1])
                chamber.ink.path(
                  chamber.ink.seq(8, (t) => rail(t, h * sign)),
                  0.53,
                  0.67 * mix,
                );
          }
        }
      }
    for (let j = 0; j < n; j++) {
      const { a, paths } = data[j];
      for (let k = 0; k < pairs.length; k++) {
        const [i, l] = pairs[k],
          r = paths[k];
        if (!visible[i] || !visible[l] || (!chamber.ink.solo && k >= 3 && j % 3 !== k - 3)) continue;
        const direct = k >= 3,
          live = Math.tanh(r.activity / (i ? 22 : 160));
        if (live < 0.018) continue;
        const front = (1 + Math.cos(a - az)) * 0.5;
        const opacity =
          (chamber.ink.solo ? 0.95 : direct ? 0.42 : 0.69) * (0.48 + 0.52 * front) * Math.sqrt(live);
        const from = anchor(i, a, l),
          to = anchor(l, a);
        const tangent = chamber.ink.polar(a + chamber.ink.pi / 2, 1, 0);
        const rise = [0.07, 0.08, 0.23, 0.13, 0.31][k];
        const half = (0.009 + 0.018 * r.coupled + 0.016 * r.lock) * (direct ? 0.78 : 1);
        const strand = (t, side = 0) => {
          const p = from.clone().lerp(to, t),
            s = Math.sin(chamber.ink.pi * t);
          p.y += s * rise;
          return p.addScaledVector(tangent, s * (half * side + 0.038 * (i ? -1 : 1)));
        };
        const weight = 0.42 + 1.28 * live + 0.63 * r.coupled;
        const constructive = 0.5 + 0.5 * r.overlap;
        chamber.ink.path(
          chamber.ink.seq(18, (t) => strand(t)),
          weight * (0.27 + 0.78 * constructive),
          opacity,
        );
        for (let side of [-1, 1])
          chamber.ink.path(
            chamber.ink.seq(16, (t) => strand(t, side)),
            0.44 + 0.36 * (1 - constructive),
            opacity * (0.49 + 0.48 * r.coupled),
          );
        // A stable phase difference closes the open filaments into a mesh.
        const ribs = 20;
        if (r.lock > 0.035)
          for (let m = 1; m < ribs; m++) {
            const t = m / ribs;
            chamber.ink.path(
              [strand(t, -1), strand(t, 1)],
              0.44 + 0.45 * r.lock,
              opacity * r.lock * chamber.windowProfile.clamp(1 + 18 * r.lock - 2 * Math.abs(m - 10), 0, 1),
            );
          }
        const flow = Math.tanh(Math.abs(r.power) / (i ? 10 : 70));
        if (flow > 0.03) {
          const sign = Math.sign(r.power);
          for (let m = 0; m < 6; m++) {
            const t = r.travel - sign * m * 0.026,
              u = t - sign * 0.028;
            if (t < 0 || t > 1 || u < 0 || u > 1) continue;
            const pulse = (1 - m / 6) * flow;
            chamber.ink.path(
              [strand(u), strand(t)],
              0.9 + 3.1 * pulse,
              Math.min(1, opacity * 1.8) * (0.3 + 0.7 * pulse),
            );
          }
        }
      }
    }
  }
  return {
    step,
    render,
    strength,
    data,
    pairs,
  };
}

export function createFrameBody(chamber) {
  // Three elastic hoops driven by pressure sampled on the inner wall.
  // The finite orbit and divisibility links also transmit displacement.

  const N = 72,
    size = 3 * N;
  const make = () => new Float64Array(size);
  const pos = make(),
    vel = make(),
    force = make(),
    pair = make(),
    degree = make(),
    dv = make();
  let last = null,
    joins = [],
    perimeter = 1;
  const index = (layer, a) => N * layer + (((Math.round((a * N) / chamber.windowProfile.tau) % N) + N) % N);
  function sample(layer, a) {
    if (!chamber.skin.enabled) return 0;
    const z = ((((a / chamber.windowProfile.tau) % 1) + 1) % 1) * N,
      i = Math.floor(z),
      j = N * layer;
    const A = pos[j + ((i + N - 1) % N)],
      B = pos[j + (i % N)],
      C = pos[j + ((i + 1) % N)],
      D = pos[j + ((i + 2) % N)],
      t = z - i;
    return B + 0.5 * t * (C - A + t * (2 * A - 5 * B + 4 * C - D + t * (3 * (B - C) + D - A)));
  }
  function step() {
    if (!chamber.skin.enabled) return;
    if (!chamber.synth.playing || chamber.ink.svg || !chamber.synth.audio) return;
    const now = chamber.synth.audio.currentTime,
      dt = last === null ? 0 : chamber.windowProfile.clamp(now - last, 0, 0.085);
    last = now;
    if (!dt) return;
    for (let k = 0; k < size; k++) {
      const l = Math.floor(k / N),
        a = (chamber.windowProfile.tau * (k % N)) / N;
      const p = chamber.skin.load(a, l);
      force[k] =
        chamber.acoustics.roomOn && chamber.skin.enabled
          ? Math.tanh(
              1.65 * p + 0.78 * chamber.beats.field(l + 1, a) + 0.51 * chamber.anticipation.field(l + 1, a),
            )
          : 0;
    }
    const count = Math.ceil(dt * 180),
      h = dt / count;
    for (let j = 0; j < count; j++) {
      pair.fill(0);
      for (const [a, b] of joins) {
        const d = pos[b] - pos[a];
        pair[a] += d;
        pair[b] -= d;
      }
      for (let k = 0; k < size; k++) {
        const l = Math.floor(k / N),
          i = k % N,
          u = pos[k];
        const lap = pos[i ? k - 1 : k + N - 1] + pos[i === N - 1 ? k - N + 1 : k + 1] - 2 * u;
        const radial = (l ? pos[k - N] - u : 0) + (l < 2 ? pos[k + N] - u : 0);
        const stiffness =
          (470 - 100 * l) * (1 + 0.26 * chamber.archive.fieldAt(l + 1, (chamber.windowProfile.tau * i) / N));
        dv[k] =
          stiffness * (force[k] - u) +
          970 * lap +
          95 * radial +
          (84 * pair[k]) / Math.max(1, degree[k]) -
          (23 - 3 * l) * vel[k];
      }
      for (let k = 0; k < size; k++) {
        vel[k] += dv[k] * h;
        pos[k] = chamber.windowProfile.clamp(pos[k] + vel[k] * h, -1, 1);
        if (Math.abs(pos[k]) >= 1) vel[k] = 0;
      }
    }
    let s = 0,
      prev = hoop(2, 0, 1.05, -0.23);
    for (let i = 1; i <= N; i++) {
      const q = hoop(2, (chamber.windowProfile.tau * i) / N, 1.05, -0.23);
      s += q.distanceTo(prev);
      prev = q;
    }
    perimeter = s / (2 * N * 1.05 * Math.sin(chamber.ink.pi / N));
  }
  function hoop(l, a, r, y) {
    if (!chamber.skin.enabled) return chamber.ink.polar(a, r, y);
    const u = sample(l, a),
      v = sample(l, a + 0.2);
    const memory = chamber.archive.fieldAt(l + 1, a);
    const dr =
      chamber.foresight.offset(l + 1, a) + 0.084 * memory + (l === 0 ? 0.068 : l === 1 ? 0.064 : 0.093) * u;
    return chamber.ink.polar(
      a + 0.021 * (v - u),
      r + dr,
      y + 0.12 * memory + (0.085 + 0.018 * l) * (0.65 * u + 0.35 * v),
    );
  }
  function linkGraph(n, sites, ps, ints) {
    if (chamber.ink.svg) return;
    joins = [];
    degree.fill(0);
    function join(a, b) {
      if (a !== b) {
        joins.push([a, b]);
        degree[a]++;
        degree[b]++;
      }
    }
    for (let i = 1; i < sites.length; i++)
      join(
        index(0, (chamber.windowProfile.tau * sites[i - 1]) / n),
        index(0, (chamber.windowProfile.tau * sites[i]) / n),
      );
    for (const x of ints)
      for (const p of chamber.counterpoint.edges(x, ps))
        join(
          index(1, (chamber.windowProfile.tau * ps.indexOf(p)) / ps.length),
          index(2, chamber.ink.angle(x)),
        );
  }
  function bowed(a, b, l, t) {
    const q = a.clone().lerp(b, t);
    const u = sample(l, Math.atan2(a.x, a.z)),
      v = sample(l ? 2 : 0, Math.atan2(b.x, b.z));
    q.y +=
      0.085 * Math.min(1, a.distanceTo(b) * 2) * Math.sin(chamber.ink.pi * t) * chamber.time.blend(u, v, t);
    return q;
  }
  function line(a, b, l, end = 1) {
    return chamber.ink.seq(8, (t) => bowed(a, b, l, t * end));
  }
  function length(a, b, l) {
    let d = 0,
      last = a;
    for (let i = 1; i <= 8; i++) {
      const p = bowed(a, b, l, i / 8);
      d += last.distanceTo(p);
      last = p;
    }
    return d;
  }
  function bend(kind, L, e) {
    if (kind === 'lead') {
      const a = chamber.ink.angle(chamber.crests.cursor);
      return chamber.windowProfile.clamp(-130 * (perimeter - 1) - 31 * sample(2, a), -42, 42);
    }
    if (kind === 'drums') {
      const a = chamber.spatial.orbitPoint(e.a, L.x, 0),
        b = chamber.spatial.orbitPoint(e.b, L.x, 0);
      const rest = 0.93 * Math.abs(Math.sin((chamber.ink.pi * (e.a - e.b)) / L.x));
      const strain =
        rest > 0.02 ? length(a, b, 0) / rest - 1 : sample(0, (chamber.windowProfile.tau * e.a) / L.x) * 0.15;
      return chamber.windowProfile.clamp(-880 * strain, -185, 185);
    }
    const ps = chamber.counterpoint.sieveNodes(
        Math.max(chamber.windowProfile.start + chamber.windowProfile.span, e.m),
      ),
      z = (chamber.windowProfile.tau * ps.indexOf(e.p)) / ps.length;
    const a = chamber.spatial.sievePoint(e.p, ps, 0),
      b = chamber.ink.loc(e.m, 1.045, -0.22);
    const ref = chamber.ink
      .polar(z, 0.55, -0.065)
      .distanceTo(
        chamber.windowProfile.radial
          ? chamber.ink.polar(chamber.ink.angle(e.m), 1.045, -0.22)
          : new chamber.ink.V(
              ((e.m - chamber.windowProfile.start) / chamber.windowProfile.span - 0.5) * 2.55,
              -0.22,
              0.295 * 1.75,
            ),
      );
    return chamber.windowProfile.clamp(-520 * (length(a, b, 1) / Math.max(0.1, ref) - 1), -78, 78);
  }
  function listen() {
    if (!chamber.synth.playing || !chamber.synth.audio || chamber.ink.svg) return;
    const now = chamber.synth.audio.currentTime;
    for (const event of chamber.time.strikes) {
      if (!event.kind) continue;
      if (event.kind === 'time') {
        chamber.spatial.vectorParams(event.pan, 'position', event.point, now, 'follow');
        continue;
      }
      const cents = bend(event.kind, event.L, event.e);
      for (const node of event.nodes) if (node.detune) node.detune.setTargetAtTime(cents, now, 0.022);
    }
    if (chamber.time.running && chamber.time.queue.length && now - chamber.spatial.lastRouteUpdate > 0.065) {
      chamber.spatial.lastRouteUpdate = now;
      chamber.spatial.resetRoutes(true);
    }
  }
  function vibrationAt(a, l) {
    const k = index(l, a);
    return {
      x: pos[k],
      v: vel[k],
      force:
        (470 - 100 * l) *
        (1 + 0.26 * chamber.archive.fieldAt(l + 1, (chamber.windowProfile.tau * (k % N)) / N)) *
        force[k],
    };
  }
  return {
    vibrationAt,
    step,
    hoop,
    sample,
    linkGraph,
    bowed,
    line,
    length,
    bend,
    listen,
    get perimeter() {
      return perimeter;
    },
    get ranges() {
      return [0, 1, 2].map((l) => Math.max(...pos.slice(l * N, (l + 1) * N).map(Math.abs)));
    },
  };
}

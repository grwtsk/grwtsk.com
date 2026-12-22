import { timeGap } from '../score/timing.js';

export function createHorizon(chamber) {
  // Silent counterfactual replay of the same twelve measured gaps. No audio
  // nodes, scheduler writes or random draws occur in the candidate loop.

  const N = 12,
    zero = (n) => Array(n).fill(0),
    avg = (a) => a.reduce((s, x) => s + x, 0) / a.length;
  const model = zero(4).map(() => zero(18)),
    rows = zero(16).map(() => zero(6));
  let tape = [],
    observations = 0,
    rounds = 0,
    choice = -1,
    active = null,
    finished = 0;
  // Store a phase for every geometric and musical control at each gap.
  // Phase mutation preserves the original bounds on both feedback terms.
  let seed = 2917703,
    born = 0;
  const children = [];
  function rand() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  function phaseAt(id, j, k) {
    if (id >= 16) return (children[id - 16].genes[j * 8 + k] * chamber.windowProfile.tau) / 65536;
    return (
      chamber.windowProfile.tau *
      ((id & 1 ? -j : j) / N + (k % 4) / 4 + (id >> 2) / 4 + (k >= 4 ? (id & 2 ? 0.25 : -0.25) : 0))
    );
  }
  // Each child owns its phrase. Later changes to the memory bank cannot
  // change a rehearsed score, even during scheduling look-ahead.
  function sources() {
    return chamber.recurring.save().filter((m) => m.count >= 2 && m.phrase && m.track);
  }
  function mate(child, a, b) {
    const bank = sources();
    if (!bank.length && !a?.motif && !b?.motif) return child;
    const pick = (p, n) => p?.motif || bank[n % bank.length]?.phrase || a?.motif || b?.motif;
    const n = Math.floor(rand() * bank.length),
      x = pick(a, n),
      y = pick(b, n + 1);
    const mutation = Math.floor(4 * rand()),
      dir = rand() < 0.5 ? -1 : 1;
    const root = chamber.windowProfile.clamp(x[0].pitch, 3, 16);
    child.motif = x.map((_, j) => {
      const phrase = j < 2 ? x : y,
        v = phrase[j];
      const wave = (k) =>
        avg(
          [0, 4, 8].map((t) => Math.sin((child.genes[(j + t) * 8 + k] * chamber.windowProfile.tau) / 65536)),
        );
      const pitch = chamber.windowProfile.clamp(
        root + v.pitch - phrase[0].pitch + Math.round(wave(3)) + (j === mutation ? dir : 0),
        1,
        18,
      );
      return {
        pitch,
        answer: chamber.windowProfile.clamp(pitch + v.answer - v.pitch + Math.round(wave(2)), 0, 20),
        beat: chamber.windowProfile.clamp(v.beat + 0.085 * wave(1), 0.68, 1.34),
        gate: chamber.windowProfile.clamp(v.gate + 0.047 * wave(3), 0.07, 0.41),
        accent: chamber.windowProfile.clamp(
          v.accent + 0.105 * wave(0) + (j === mutation ? 0.044 : 0),
          0.6,
          1.12,
        ),
      };
    });
    if (child.motif.every((v) => v.pitch === child.motif[0].pitch)) child.motif[2].pitch += dir;
    child.genes = child.genes.map((g, k) => {
      const j = k >> 3,
        i = k % 4,
        v = child.motif[j % 4],
        prev = child.motif[(j + 3) % 4];
      const pressure = [
        v.accent - 0.85,
        v.beat - 1,
        (v.answer - v.pitch - 3) / 9,
        (v.pitch - prev.pitch) / 6,
      ][i];
      const imprint = bank.length ? bank[n].track[j % 6][i] : 0;
      return (g + Math.round(5300 * chamber.windowProfile.clamp(pressure + 0.4 * imprint, -1, 1))) & 65535;
    });
    child.first = 0;
    child.qualified = false;
    return child;
  }
  function gesture(id, j, action) {
    const motif = children[id - 16]?.motif;
    if (!motif)
      return {
        pitch: 0,
        reply: 0,
        ratio: 1,
        delay: 0,
        gate: 0,
        gain: 1,
      };
    const v = motif[j % 4],
      root = motif[0];
    return {
      pitch: chamber.windowProfile.clamp(v.pitch - root.pitch, -4, 4),
      reply: chamber.windowProfile.clamp(v.answer - root.answer, -4, 4),
      ratio: 1 + 0.32 * (v.beat - 1),
      delay: 0.07 * (v.beat - 1),
      gate: 0.23 * (v.gate - 0.24),
      gain: chamber.windowProfile.clamp(1 + 0.36 * (v.accent - 0.86) + 0.04 * action[0], 0.87, 1.11),
    };
  }
  function features(pitch, reply, beat, delay, gate, level) {
    return [
      pitch / 24 - 1,
      reply / 24 - 1,
      Math.tanh(Math.log(Math.max(0.02, beat) * 2)),
      delay - 0.5,
      gate - 0.24,
      level * 3,
    ];
  }
  function cross(a, b, exploring) {
    const cut = exploring ? 3 + Math.floor(7 * rand()) : 8 + Math.floor(2 * rand()),
      start = Math.floor(N * rand());
    const history = [a, b].map((i) => calibration.individual[i]);
    const pressure = zero(4).map((_, i) => 0.035 + avg(history.map((q) => q.wall[i])));
    let pick = rand() * pressure.reduce((x, y) => x + y, 0);
    const layer = pressure.findIndex((v, i) => (pick -= v) <= 0 || i === 3),
      pivot = Math.floor(N * rand());
    const turn = (rand() < 0.5 ? -1 : 1) * (exploring ? 0.26 + 0.36 * rand() : 0.055 + 0.135 * rand()),
      coupling = rand() < 0.5 ? -1 : 1;
    const genes = zero(96).map((_, x) => {
      const j = x >> 3,
        k = x % 8,
        u = (j - start + N) % N;
      const f = u === 0 || u === cut ? 0.5 : u < cut ? 0 : 1;
      const p = phaseAt(a, j, k),
        d = phaseAt(b, j, k) - p;
      const dist = Math.min(Math.abs(j - pivot), N - Math.abs(j - pivot));
      const bend =
        turn *
        Math.exp(-0.48 * dist * dist) *
        [1, -0.24, 0.32, -0.24][(k - layer + 4) % 4] *
        (k < 4 ? 1 : coupling);
      return (
        Math.round(
          ((p + f * Math.atan2(Math.sin(d), Math.cos(d)) + bend) * 65536) / chamber.windowProfile.tau,
        ) & 65535
      );
    });
    const key = (id) => (id < 16 ? id : children[id - 16].key);
    const depth = (id) => (id < 16 ? 0 : children[id - 16].depth);
    const child = mate(
      {
        key: 16 + born++,
        parents: [key(a), key(b)],
        depth: 1 + Math.max(depth(a), depth(b)),
        genes,
        first: 0,
        qualified: false,
      },
      children[a - 16],
      children[b - 16],
    );
    // Keep more of the contour when the live phrase lost contrast.
    if (child.motif) {
      const deficit = (k) => chamber.windowProfile.clamp(-avg(history.map((q) => q.art[k])), 0, 0.12);
      child.motif.forEach((v) => {
        v.accent = chamber.windowProfile.clamp(v.accent + (v.accent - 0.86) * 3 * deficit(0), 0.6, 1.12);
        v.beat = chamber.windowProfile.clamp(v.beat + (v.beat - 1) * 3 * deficit(1), 0.68, 1.34);
        v.gate = chamber.windowProfile.clamp(v.gate + (v.gate - 0.24) * 3 * deficit(5), 0.07, 0.41);
      });
    }
    return child;
  }
  function breed(parents, base) {
    if (parents.length < 2) return;
    parents.sort((a, b) => b.rank - a.rank);
    const draw = (list) => list[Math.floor(rand() ** 2 * Math.min(6, list.length))].id;
    const top = parents[0];
    const exploring =
      rand() <
      chamber.windowProfile.clamp(
        0.12 + 0.64 * (1 - top.trust) + 0.15 * avg(parents.map((p) => p.explore)),
        0.12,
        0.85,
      );
    // Keep one strong anchor even when exploring. Prefer a less-tested
    // partner with a different phase contour for wide crosses.
    const a = exploring ? draw(parents) : top.id;
    const others = parents.filter((p) => p.id !== a);
    const difference = (id) => avg(zero(8).map((_, k) => 1 - Math.cos(phaseAt(a, 3, k) - phaseAt(id, 3, k))));
    if (exploring)
      others.sort((x, y) => y.explore + 0.19 * difference(y.id) - (x.explore + 0.19 * difference(x.id)));
    const b = exploring ? draw(others) : others[0].id;
    let slot = children.length + 16;
    if (slot >= 24) {
      let worst = Infinity;
      rows.forEach((s, i) => {
        if (i < 16 || i === active?.id || i === choice || i === a || i === b || s[0] < 4) return;
        const merit =
          priority(i, base, s[1]).rank + 0.006 * s[2] + 0.2 * s[4] + (children[i - 16].qualified ? 0.005 : 0);
        if (merit < worst) {
          slot = i;
          worst = merit;
        }
      });
      if (slot === 24) return;
    }
    children[slot - 16] = cross(a, b, exploring);
    rows[slot] = zero(6);
    calibration.individual[slot] = fresh();
    evidence.local[slot] = blankTrust();
  }
  const path = (id, j, e) =>
    zero(8).map((_, k) => {
      if (id < 0) return 0;
      const i = k % 4,
        phase = phaseAt(id, j, k);
      const response = Math.tanh(6 * (e[i] + 0.25 * e[(i + 1) % 4]));
      return 0.26 * Math.sin(phase) + 0.36 * response * Math.cos(phase);
    });
  const norm = (a, b) => (a - b) / (0.025 + a + b);
  // Compare an immutable winning replay with the 12 actually heard gaps.
  // Shared corrections generalize across families. Slot-specific history
  // follows the individual, not its position in the population.
  const fresh = () => ({
    n: 0,
    miss: 0,
    optimism: 0,
    art: zero(8),
    wall: zero(4),
  });
  const feedback = () => ({
    n: 0,
    w: zero(4).map(() => zero(12)),
    art: zero(8),
    burden: 0,
    individual: rows.map(fresh),
  });
  let calibration = feedback();
  function signature(a, j, v) {
    return [
      ...a,
      0.5 * Math.cos((chamber.windowProfile.tau * j) / N),
      0.5 * Math.sin((chamber.windowProfile.tau * j) / N),
      v.pitch / 4,
      (v.gain - 1) * 6,
    ];
  }
  function correct(id, raw) {
    const q = calibration.individual[id];
    return {
      ...raw,
      art: raw.art.map(
        (x, k) => x * Math.exp(chamber.windowProfile.clamp(calibration.art[k] + q.art[k], -0.16, 0.16)),
      ),
      reg: chamber.windowProfile.clamp(raw.reg + calibration.burden, 0, 1),
    };
  }
  // Each record tracks completed performances, signed bias and variance,
  // layer and expression mismatch, and the last observed performance.
  const blankTrust = () => zero(6);
  let evidence = {
    local: rows.map(blankTrust),
    context: zero(8).map(blankTrust),
  };
  function contextFor(id, base) {
    return (
      (children[id - 16]?.motif ? 4 : 0) + (base.art[0] > 0.58 ? 2 : 0) + (avg(base.losses) > 0.06 ? 1 : 0)
    );
  }
  function updateTrust(run, score, wall, expression) {
    const delta = chamber.windowProfile.clamp(run.estimate - score, -0.6, 0.6);
    for (const r of [evidence.local[run.id], evidence.context[run.context]]) {
      const rate = 1 / Math.min(12, ++r[0]),
        diff = delta - r[1];
      r[1] += rate * diff;
      r[2] = (1 - rate) * (r[2] + rate * diff * diff);
      r[3] += rate * (wall - r[3]);
      r[4] += rate * (expression - r[4]);
      r[5] = finished + 1;
    }
  }
  function confidence(id, base) {
    const r = evidence.local[id],
      context = contextFor(id, base),
      g = evidence.context[context];
    const n = r[0] * 2 ** (-Math.max(0, finished - r[5] - 4) / 18);
    const local = n / (n + 3),
      shared = g[0] / (g[0] + 4);
    // Limited evidence is reducible by trying the pair. Scatter among
    // repeated performances is a risk, not a reward for exploration.
    const novelty = 1 / Math.sqrt(1 + n + 0.16 * Math.min(8, g[0]));
    const risk = (v) =>
      Math.min(1, Math.hypot(v[1], Math.sqrt(Math.max(0, v[2]))) / 0.22 + 2 * v[3] + 1.1 * v[4]);
    const noise = local * risk(r) + (1 - local) * (shared * risk(g) + (1 - shared) * 0.28);
    const trust = chamber.windowProfile.clamp((1 - 0.55 * novelty) * (1 - 0.83 * noise), 0.06, 0.97);
    return {
      trust,
      noise,
      context,
      novelty,
      explore: novelty * (1 - local * risk(r)) ** 2 * (1 - 0.35 * noise),
    };
  }
  function priority(id, base, estimate) {
    const u = confidence(id, base),
      s = rows[id];
    const heard = s[3] / (s[3] + 3);
    const live = chamber.windowProfile.clamp(s[4], -0.035, 0.035) * heard;
    const rank =
      (0.36 + 0.64 * u.trust) * estimate +
      (0.34 + 0.66 * (1 - u.trust)) * live +
      0.0035 * u.explore -
      0.003 * u.noise * (1 - u.novelty) -
      surprise(id);
    return {
      ...u,
      rank,
    };
  }
  function readTrust(data) {
    evidence = {
      local: rows.map(blankTrust),
      context: zero(8).map(blankTrust),
    };
    const ok = (a, n) =>
      Array.isArray(a) &&
      a.length === n &&
      a.every(
        (r) =>
          Array.isArray(r) &&
          r.length === 6 &&
          r.every(Number.isFinite) &&
          Number.isSafeInteger(r[0]) &&
          r[0] >= 0 &&
          r[0] <= finished &&
          Math.abs(r[1]) <= 0.61 &&
          r.slice(2, 5).every((x) => x >= 0 && x <= 1) &&
          Number.isSafeInteger(r[5]) &&
          r[5] >= 0 &&
          r[5] <= finished,
      );
    if (data && ok(data.local, rows.length) && ok(data.context, 8))
      evidence = {
        local: data.local.map((r) => r.slice()),
        context: data.context.map((r) => r.slice()),
      };
  }
  function surprise(id) {
    const q = calibration.individual[id];
    return (q.n / (q.n + 4)) * (0.009 * q.miss + 0.026 * chamber.windowProfile.clamp(q.optimism, -0.1, 0.4));
  }
  function reconcile(run, actual, score) {
    const c = calibration,
      q = c.individual[run.id],
      prediction = run.prediction;
    const miss = zero(4),
      updates = zero(4).map(() => zero(12));
    run.heard.forEach((row, j) => {
      const p = run.replay[j],
        weight = j >= 8 ? 1.5 : 0.75;
      row.e.forEach((x, i) => {
        const residual = chamber.windowProfile.clamp(x - p.e[i], -0.24, 0.24);
        miss[i] += (weight * Math.abs(residual)) / N;
        p.signature.forEach((z, k) => (updates[i][k] += (weight * z * residual) / N));
      });
    });
    c.n++;
    q.n++;
    const rate = 1 / Math.min(7, q.n);
    c.w.forEach((w, i) => {
      w.forEach(
        (x, k) => (w[k] = chamber.windowProfile.clamp(0.952 * x + 0.052 * updates[i][k], -0.012, 0.012)),
      );
      q.wall[i] += rate * (miss[i] - q.wall[i]);
    });
    const artError = actual.art.map((x, k) =>
      chamber.windowProfile.clamp(norm(x, prediction.art[k]), -0.45, 0.45),
    );
    artError.forEach((x, k) => {
      c.art[k] = chamber.windowProfile.clamp(0.96 * c.art[k] + 0.047 * x, -0.09, 0.09);
      q.art[k] = chamber.windowProfile.clamp(0.94 * q.art[k] + 0.16 * x, -0.12, 0.12);
    });
    c.burden = chamber.windowProfile.clamp(
      0.95 * c.burden + 0.055 * chamber.windowProfile.clamp(actual.reg - prediction.reg, -0.12, 0.12),
      -0.018,
      0.018,
    );
    updateTrust(run, score, avg(miss), avg(artError.map(Math.abs)));
    const loss =
      avg(miss) + 0.32 * avg(artError.map(Math.abs)) + 0.25 * Math.abs(actual.reg - prediction.reg);
    q.miss += rate * (loss - q.miss);
    q.optimism += rate * (run.estimate - score - q.optimism);
  }
  function loadCalibration(c) {
    calibration = feedback();
    const bounded = (x, b) => Number.isFinite(x) && Math.abs(x) <= b;
    const vector = (a, n, b) => Array.isArray(a) && a.length === n && a.every((x) => bounded(x, b));
    const count = (x) => Number.isSafeInteger(x) && x >= 0 && x <= 1e12;
    if (
      !c ||
      !count(c.n) ||
      !vector(c.art, 8, 0.09) ||
      !bounded(c.burden, 0.018) ||
      !Array.isArray(c.w) ||
      c.w.length !== 4 ||
      !c.w.every((w) => vector(w, 12, 0.012)) ||
      !Array.isArray(c.individual) ||
      c.individual.length !== rows.length ||
      !c.individual.every(
        (q) =>
          q &&
          count(q.n) &&
          bounded(q.miss, 1) &&
          q.miss >= 0 &&
          bounded(q.optimism, 4) &&
          vector(q.art, 8, 0.12) &&
          vector(q.wall, 4, 0.25),
      )
    )
      return;
    calibration = JSON.parse(JSON.stringify(c));
  }
  function train(prev, r) {
    // Local response of all four error channels to prior residuals, wall
    // drive and musical controls. Ridge-like leakage bounds old evidence.
    const x = [
      ...prev.map((v) => v * 4),
      ...r.inputs,
      ...features(r.pitch, r.reply, r.beat, r.answer, r.gate, r.level),
    ];
    const rate = 0.31 / (1 + x.reduce((s, v) => s + v * v, 0));
    model.forEach((w, i) => {
      const y = w.reduce((s, v, j) => s + v * x[j], 0);
      const d = chamber.windowProfile.clamp(r.e[i] - y, -0.3, 0.3);
      for (let j = 0; j < w.length; j++)
        w[j] = chamber.windowProfile.clamp(0.997 * w[j] + rate * d * x[j], -0.14, 0.14);
    });
  }
  function report(seq) {
    const losses = zero(4).map((_, i) => avg(seq.map((r, j) => Math.abs(r.e[i]) * (j >= 8 ? 1.5 : 0.75))));
    const change = (k) => avg(seq.slice(1).map((r, j) => Math.abs(r[k] - seq[j][k])));
    return {
      losses,
      tail: avg(seq.slice(-4).map((r) => avg(r.e.map(Math.abs)))),
      art: [
        avg(seq.map((r) => r.range)),
        change('beat'),
        change('answer'),
        change('level'),
        avg(seq.map((r) => r.level)),
        change('gate'),
        change('pitch'),
        change('reply'),
      ],
      reg: avg(seq.map((r) => r.reg)),
    };
  }
  function assess(base, alt) {
    const gain = base.losses.map((x, i) => norm(x, alt.losses[i]));
    const tail = norm(base.tail, alt.tail);
    const drops = base.art.map((x, i) => Math.max(0, norm(x, alt.art[i])));
    const cost = avg(drops) + Math.max(0, alt.reg - base.reg);
    const score = 0.62 * avg(gain) + 0.24 * tail + 0.14 * Math.min(...gain) - 0.6 * cost;
    return {
      score,
      ok:
        score > 0.0001 &&
        tail >= -0.01 &&
        Math.min(...gain) > -0.025 &&
        Math.max(...drops) < 0.085 &&
        alt.reg <= base.reg + 0.025,
    };
  }
  function simulate(id, seq) {
    // Carry the candidate phase through all twelve gaps, starting from
    // the observed phase at the left edge of the recording.
    let lag = seq[0].timing.incoming;
    let drift = zero(4),
      elastic = zero(4),
      previous = zero(4);
    return seq.map((r, j) => {
      const a = path(id, j, previous),
        m = a.slice(4);
      elastic = elastic.map((x, i) => 0.38 * x + 0.62 * a[i]);
      const v = gesture(id, j, a);
      const pitch = chamber.synth.notes[chamber.windowProfile.clamp(r.index + v.pitch, 0, 20)],
        reply = chamber.synth.notes[chamber.windowProfile.clamp(r.answerIndex + v.reply, 0, 20)];
      const gain = (1 + 0.064 * avg(m)) * v.gain;
      const timing = timeGap(r.timing, lag, { action: a, v });
      lag = timing.lag;
      const beat = timing.duration;
      const { answer, gate } = timing.feel;
      const prior = features(r.pitch, r.reply, r.beat, r.answer, r.gate, r.level);
      const change = features(pitch, reply, beat, answer, gate, r.level * gain).map((x, k) => x - prior[k]);
      const delta = [
        ...drift.map((v) => 4 * v),
        ...elastic.map((x) => 0.58 * x),
        ...m.map((x) => 0.46 * x),
        ...change,
      ];
      drift = model.map((w) =>
        chamber.windowProfile.clamp(
          w.reduce((s, x, i) => s + x * delta[i], 0),
          -0.09,
          0.09,
        ),
      );
      const profile = signature(a, j, v);
      drift = drift.map((x, i) =>
        chamber.windowProfile.clamp(
          x +
            chamber.windowProfile.clamp(
              calibration.w[i].reduce((s, w, k) => s + w * profile[k], 0),
              -0.016,
              0.016,
            ),
          -0.09,
          0.09,
        ),
      );
      previous = r.e.map((v, i) => chamber.windowProfile.clamp(v + drift[i], -1, 1));
      return {
        ...r,
        signature: profile,
        e: previous,
        range: r.range * gain,
        timing,
        beat,
        answer,
        pitch,
        reply,
        gate,
        level: r.level * gain,
        reg: r.reg + 0.012 * avg(elastic.map(Math.abs)),
      };
    });
  }
  function rehearse() {
    // Older files contain geometry alone. Pair it once and invalidate all
    // old fitness before any joint comparison.
    if (sources().length)
      children.forEach((c, k) => {
        if (!c.motif && active?.id !== k + 16) {
          mate(c);
          rows[k + 16] = zero(6);
          calibration.individual[k + 16] = fresh();
          evidence.local[k + 16] = blankTrust();
        }
      });
    const base = report(tape),
      parents = [];
    let best = 0,
      winner = null;
    choice = -1;
    rounds++;
    rows.forEach((s, id) => {
      const replay = simulate(id, tape),
        raw = report(replay),
        prediction = correct(id, raw);
      const result = assess(base, prediction),
        rate = 1 / Math.min(10, ++s[0]);
      // Learned offsets must never waive the original expression limits.
      const direct = assess(base, raw);
      result.ok = result.ok && direct.ok;
      s[1] += rate * (result.score - s[1]);
      s[2] += rate * (+result.ok - s[2]);
      const estimate = 0.48 * result.score + 0.52 * s[1];
      const u = priority(id, base, estimate),
        rank = u.rank;
      const child = children[id - 16];
      if (child && result.ok) {
        if (!child.first) child.first = observations;
        else if (observations - child.first >= N) child.qualified = true;
      }
      const proven = !child || child.qualified;
      const reliable = !(s[3] >= 2 && s[4] < -0.035);
      if (proven && reliable && result.ok && s[0] >= 2 && s[2] >= 0.35 && rank > 0)
        parents.push({
          id,
          ...u,
        });
      if (
        proven &&
        s[0] >= 2 &&
        result.ok &&
        s[2] >= 0.45 &&
        s[1] > 0 &&
        rank > best &&
        !(s[3] >= 2 && s[4] < -0.035)
      ) {
        choice = id;
        best = rank;
        winner = {
          replay,
          prediction,
          estimate: result.score,
          context: u.context,
          trust: u.trust,
        };
      }
    });
    // Selection is frozen before breeding. A new child cannot sound here.
    breed(parents, base);
    if (!active && choice >= 0)
      active = {
        ...winner,
        id: choice,
        index: 0,
        base,
        heard: [],
        prior: tape.at(-1).e,
      };
  }
  function schedule(L) {
    if (!active || active.index >= N || !L.forecast || L.sequence) return;
    const j = active.index++,
      id = active.id;
    const action = path(id, j, active.prior),
      v = gesture(id, j, action);
    L.sequence = {
      owner: active,
      id,
      j,
      action,
      v,
    };
    L.A = {
      ...L.A,
      lead: chamber.windowProfile.clamp(L.A.lead + v.pitch, 0, 20),
    };
  }
  function reset() {
    active = null;
    tape = [];
    choice = -1;
  }
  function finish(L, m) {
    const r = L.interference;
    if (!m?.frames || !r || r.mass < 0.24 || !L.forecast || m.high < 0.001) {
      reset();
      return;
    }
    const e = zero(4).map((_, i) => r.sum[8 + i] / r.mass - L.forecast.expected[7 + i]);
    const row = {
      e,
      inputs: m.inputs.map((v) => v / m.frames),
      range: (m.high - m.low) / (0.005 + m.high),
      level: m.total / m.frames,
      reg: m.burden / m.frames,
      timing: L.timing,
      beat: L.duration,
      answer: L.feel.answer,
      gate: L.feel.gate,
      index: L.A.lead,
      pitch: chamber.synth.notes[L.A.lead],
      answerIndex: L.answers[0]?.index ?? L.A.lead,
      reply: chamber.synth.notes[L.answers[0]?.index ?? L.A.lead],
    };
    if (tape.length) train(tape.at(-1).e, row);
    tape.push(row);
    if (tape.length > N) tape.shift();
    observations++;
    if (active && L.sequence?.owner === active) {
      active.prior = e;
      active.heard.push(row);
      if (active.heard.length === N) {
        const s = rows[active.id],
          actual = report(active.heard),
          v = assess(active.base, actual);
        reconcile(active, actual, v.score);
        s[4] += (v.score - s[4]) / Math.min(6, ++s[3]);
        if (v.ok) s[5]++;
        active = null;
        finished++;
      }
    }
    if (tape.length === N && observations % 6 === 0) rehearse();
  }
  function restore(s) {
    const num = (x) => Number.isSafeInteger(x) && x >= 0 && x <= 1e12;
    const matrix = (a, n, w, b) =>
      Array.isArray(a) &&
      a.length === n &&
      a.every(
        (row) =>
          Array.isArray(row) && row.length === w && row.every((x) => Number.isFinite(x) && Math.abs(x) <= b),
      );
    const kids = s?.children ?? [];
    const validChild = (c) =>
      c &&
      (!c.motif || chamber.duets.valid(c.motif)) &&
      num(c.key) &&
      c.key >= 16 &&
      c.key < 16 + s.born &&
      num(c.depth) &&
      c.depth >= 1 &&
      c.depth <= s.born &&
      Array.isArray(c.parents) &&
      c.parents.length === 2 &&
      c.parents[0] !== c.parents[1] &&
      c.parents.every((v) => num(v) && v < c.key) &&
      num(c.first) &&
      c.first <= s.observations &&
      typeof c.qualified === 'boolean' &&
      (!c.qualified || (c.first > 0 && s.observations >= c.first + N)) &&
      Array.isArray(c.genes) &&
      c.genes.length === 96 &&
      c.genes.every((v) => num(v) && v < 65536);
    if (
      !Array.isArray(kids) ||
      kids.length > 8 ||
      !kids.every(validChild) ||
      new Set(kids.map((c) => c.key)).size !== kids.length
    )
      return;
    if (s?.children && (!num(s.born) || !num(s.seed) || s.seed > 4294967295)) return;
    if (
      !s ||
      ![s.rounds, s.observations, s.finished].every(num) ||
      (!matrix(s.model, 4, 12, 0.14) && !matrix(s.model, 4, 18, 0.14)) ||
      !matrix(s.rows, 16 + kids.length, 6, 1e12) ||
      !s.rows.every(
        (r) =>
          [r[0], r[3], r[5]].every(num) && Math.abs(r[1]) < 3 && Math.abs(r[4]) < 3 && r[2] >= 0 && r[2] <= 1,
      )
    )
      return;
    children.splice(0, children.length, ...kids);
    rows.length = 16;
    seed = s.seed ?? 2917703;
    born = s.born ?? 0;
    reset();
    observations = s.observations;
    rounds = s.rounds;
    finished = s.finished;
    s.model.forEach((r, i) => (model[i] = r.concat(zero(18 - r.length))));
    s.rows.forEach((r, i) => (rows[i] = r.slice()));
    loadCalibration(s.calibration);
    readTrust(s.evidence);
  }
  return {
    finish,
    schedule,
    reset,
    restore,
    save: () => ({
      evidence,
      calibration,
      model,
      rows,
      observations,
      rounds,
      finished,
      seed,
      born,
      children,
    }),
  };
}

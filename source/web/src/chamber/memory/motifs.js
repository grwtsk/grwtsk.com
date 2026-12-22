export function createEchoes(chamber) {
  // A browser-local score. Learn only from sounded notes, never from
  // the scheduler's look-ahead queue. Each entry describes four prime gaps.

  const bank = [],
    recent = [],
    pending = [];
  let serial = 0,
    rest = 0;
  function open(raw) {
    if (raw !== undefined && (bank.length || chamber.time.running || chamber.time.leg)) return;
    const restored = chamber.archive.read(raw, bank);
    if (restored == null) return;
    serial = restored;
    if (raw !== undefined && serial) {
      chamber.archive.save(bank, serial);
      chamber.view.paint();
    }
  }
  function snapshot() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(
      new Blob([chamber.archive.encode(bank, serial)], {
        type: 'application/json',
      }),
    );
    a.download = 'Chamber-Memory.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function listen() {
    if (
      !chamber.time.running ||
      !chamber.time.leg ||
      chamber.ink.svg ||
      !chamber.acoustics.roomOn ||
      !chamber.skin.enabled ||
      !chamber.ink.orbit ||
      !chamber.ink.graph
    )
      return;
    chamber.recurring.listen(chamber.time.leg);
    const frame = chamber.interplay.layers.flatMap((v) => [v.res, v.lock]);
    for (let k = 0; k < chamber.exchange.pairs.length; k++) {
      let sum = 0;
      for (const s of chamber.exchange.data) sum += s.paths[k].coupled * s.paths[k].lock;
      frame.push(sum / chamber.exchange.data.length);
    }
    if (frame[0] < 0.05) return;
    chamber.time.leg.samples = (chamber.time.leg.samples || 0) + 1;
    if (!chamber.time.leg.voiceprint) chamber.time.leg.voiceprint = frame;
    else
      frame.forEach(
        (x, i) =>
          (chamber.time.leg.voiceprint[i] += (x - chamber.time.leg.voiceprint[i]) / chamber.time.leg.samples),
      );
  }
  function distance(a, b) {
    let total = 0;
    for (let j = 0; j < 4; j++)
      for (let k = 0; k < 13; k++) {
        const d = a[j][k] - b[j][k],
          prev = j ? a[j - 1][k] - b[j - 1][k] : d;
        total += d * d + 0.32 * (d - prev) ** 2;
      }
    return Math.sqrt(total / 52);
  }
  // Memory is measured in completed prime gaps. Silence suspends the clock.
  let joining = null;
  // At most one variation can be outstanding. Record the uncompleted
  // suffix, including notes reserved by look-ahead. Reservations belong to
  // this audio clock only and are released on import.
  function save() {
    const first = pending[0];
    return {
      rest,
      recent,
      joining: joining && { at: joining.at, from: joining.from.id, to: joining.to.id },
      pending: first ? { id: first.m.id, first: first.j, variation: first.m.current } : null,
    };
  }
  function restore(state) {
    rest = state?.rest ?? 0;
    recent.splice(0, recent.length, ...(state?.recent ?? []));
    const join = state?.joining;
    joining = join ? { at: join.at, from: { id: join.from }, to: { id: join.to } } : null;
    pending.length = 0;
    if (!state?.pending) return;
    const { id, first, variation } = state.pending;
    const m = bank.find((item) => item.id === id);
    m.current = variation;
    for (let j = first; j < 4; j++) pending.push({ m, j, v: variation[j] });
  }
  const sector = (m) => (((m.id * 3) % 8) * chamber.windowProfile.tau) / 8 + 0.046;
  function ageBank() {
    for (const m of bank) {
      if (serial - m.last > 4) m.strength *= 2 ** (-1 / (23 + 37 * m.strength));
    }
    for (let i = bank.length - 1; i >= 0; i--) if (bank[i].strength < 0.038) bank.splice(i, 1);
    chamber.archive.fade(bank);
    if (joining && serial - joining.at >= 6) joining = null;
  }
  function related(a, b) {
    const acoustic = distance(a.print, b.print);
    if (acoustic > 0.26) return Infinity;
    let beat = 0,
      shape = 0;
    for (let i = 0; i < 4; i++) {
      beat += Math.abs(a.phrase[i].beat - b.phrase[i].beat) / 4;
      if (i)
        shape +=
          Math.abs(a.phrase[i].pitch - a.phrase[i - 1].pitch - (b.phrase[i].pitch - b.phrase[i - 1].pitch)) /
          3;
    }
    return acoustic + 0.11 * beat + 0.019 * shape;
  }
  function unite(a) {
    if (joining || serial - a.fused < 13) return;
    let b = null,
      best = 0.302;
    for (const candidate of bank) {
      if (candidate === a || candidate.strength < 0.115 || serial - candidate.last < 4) continue;
      const d = related(a, candidate);
      if (d < best) {
        b = candidate;
        best = d;
      }
    }
    if (!b) return;
    const f = chamber.windowProfile.clamp(b.strength / (a.strength + b.strength), 0.28, 0.58);
    joining = {
      at: serial,
      from: b,
      to: a,
    };
    const shift = a.phrase[0].pitch - b.phrase[0].pitch;
    // Keep the opening call, answer with the other contour in the first
    // voice's register. The complementary pitches pass to the sieve.
    a.phrase = a.phrase.map((x, i) => {
      const y = b.phrase[i],
        reply = i >= 2;
      const p = chamber.windowProfile.clamp(y.pitch + shift, 0, 19);
      return {
        pitch: reply ? p : x.pitch,
        answer: reply ? x.pitch : p,
        beat: chamber.time.blend(x.beat, y.beat, reply ? 1 - f / 2 : f / 2),
        gate: chamber.time.blend(x.gate, y.gate, f),
        accent: chamber.time.blend(x.accent, y.accent, f),
        res: chamber.time.blend(x.res, y.res, f),
        lock: chamber.time.blend(x.lock, y.lock, f),
      };
    });
    a.print = a.print.map((p, i) => p.map((x, k) => chamber.time.blend(x, b.print[i][k], f)));
    a.strength += 0.56 * (1 - a.strength) * b.strength;
    a.weave = Math.min(6, 1 + a.weave + b.weave);
    a.fused = serial;
    chamber.archive.absorb(a, b, f);
    bank.splice(bank.indexOf(b), 1);
  }
  function drawJoin() {
    if (!joining) return;
    const { from, to, at } = joining;
    const t = chamber.windowProfile.clamp((serial - at + (chamber.time.leg?.elapsed || 0)) / 6, 0, 1);
    const a = sector(from) + 0.345,
      b = sector(to) + 0.345;
    const sweep = Math.atan2(Math.sin(b - a), Math.cos(b - a));
    const strand = (u, side) => {
      const s = Math.sin(chamber.ink.pi * u),
        phase = chamber.windowProfile.tau * (3 * u - t);
      return chamber.ink.rimPoint(
        a + sweep * u,
        1.16 + s * (0.085 + 0.027 * side * Math.sin(phase)),
        -0.19 + s * (0.14 + 0.035 * side * Math.cos(phase)),
      );
    };
    const fade = Math.sin(chamber.ink.pi * t) ** 0.55;
    for (const side of [-1, 1])
      chamber.ink.path(
        chamber.ink.seq(80, (u) => strand(u, side)),
        1.35,
        fade,
      );
    for (let i = 1; i < 40; i++) {
      const u = i / 40;
      chamber.ink.path([strand(u, -1), strand(u, 1)], 0.52, fade * 0.78);
    }
    for (let i = 0; i < 4; i++) {
      const u = chamber.windowProfile.clamp(1.34 * t - i * 0.11, 0, 1);
      if (u > 0 && u < 1) chamber.ink.dot(strand(u, i % 2 ? 1 : -1), 2.8, false);
    }
  }
  function complete(L) {
    if (L.echo && L.echo === pending[0]) pending.shift();
    const had = bank.length;
    chamber.adaptation.finish(L);
    chamber.anticipation.complete(L);
    learn(L);
    chamber.recurring.complete(L, serial);
    if (had || bank.length || serial % 4 === 0) chamber.archive.save(bank, serial);
  }
  function learn(L) {
    serial++;
    ageBank();
    if (!L.voiceprint) {
      recent.length = 0;
      return;
    }
    recent.push({
      print: L.voiceprint,
      pitch: L.A.lead,
      answer: L.answers[0]?.index,
      beat: L.duration,
      accent: L.hits[0]?.amp || 0.7,
      gate: L.feel.gate,
    });
    if (recent.length > 4) recent.shift();
    if (recent.length < 4 || serial < rest || pending.length) return;
    const pattern = recent.map((x) => x.print);
    if (Math.max(...pattern.flatMap((v) => [v[1], v[3], v[5], v[7]])) < 0.16) return;
    let match = null,
      best = 0.19;
    for (const m of bank) {
      if (serial - m.last < 5) continue;
      const d = distance(pattern, m.print);
      const score = d - 0.034 * m.strength;
      if (score < best) {
        best = score;
        match = m;
      }
    }
    if (!match) {
      if (bank.some((m) => serial - m.last < 2)) return;
      const mean = recent.reduce((s, x) => s + x.beat, 0) / 4;
      const phrase = recent.map((v, j) => ({
        pitch: v.pitch,
        beat: chamber.windowProfile.clamp(v.beat / mean, 0.56, 1.55),
        accent: v.accent,
        gate: v.gate,
        answer: v.answer ?? v.pitch,
        lock: v.print[2 * j + 1],
        res: v.print[2 * j],
      }));
      let id = 0;
      while (bank.some((m) => m.id === id) || joining?.from.id === id) id++;
      if (id >= 8) {
        const weak = bank.reduce((a, b) => (a.strength < b.strength ? a : b));
        if (weak.strength > 0.21) return;
        id = weak.id;
        bank.splice(bank.indexOf(weak), 1);
      }
      bank.push({
        id,
        phrase,
        print: pattern,
        count: 0,
        last: serial,
        strength: 0.36,
        weave: 0,
        fused: 0,
      });
      return;
    }
    unite(match);
    match.strength += 0.42 * (1 - match.strength);
    match.count++;
    match.last = serial;
    rest = serial + 7;
    const seed = match.phrase;
    // Preserve the opening contour. Let the cadence absorb a new note
    // from the sieve, and periodically turn the contour upside down.
    const invert = match.count % 4 === 0 ? -1 : 1;
    const root = chamber.windowProfile.clamp(Math.round(0.5 * (L.B.lead + seed[0].pitch)), 3, 14);
    const variation = seed.map((v, j) => {
      const interval = chamber.windowProfile.clamp(v.pitch - seed[0].pitch, -6, 6);
      const end = j === 3 && match.count > 1 ? Math.sign(recent[j].pitch - v.pitch) : 0;
      return {
        ...v,
        pitch: chamber.windowProfile.clamp(root + invert * interval + end, 0, 19),
      };
    });
    if (variation.every((v) => v.pitch === root)) {
      variation[1].pitch += (seed[1].answer % 3) + 1;
      variation[2].pitch += seed[2].lock > 0.5 ? 3 : -1;
    }
    match.current = variation;
    chamber.archive.recall(match);
    variation.forEach((v, j) =>
      pending.push({
        m: match,
        j,
        v,
      }),
    );
    match.print = pattern.map((p, j) => p.map((x, k) => chamber.time.blend(match.print[j][k], x, 0.18)));
    seed.forEach((v, j) => {
      v.beat = chamber.time.blend(
        v.beat,
        chamber.windowProfile.clamp(recent[j].beat / L.duration, 0.6, 1.4),
        0.18,
      );
      v.lock = chamber.time.blend(v.lock, recent[j].print[2 * j + 1], 0.22);
      v.res = chamber.time.blend(v.res, recent[j].print[2 * j], 0.22);
      if (j === 3)
        v.pitch = chamber.windowProfile.clamp(seed[0].pitch + invert * (variation[j].pitch - root), 0, 19);
    });
  }
  function prepare(L) {
    if (L.prepared) return;
    L.prepared = true;
    const old = bank.filter((m) => m.last < serial + 1).sort((a, b) => b.strength - a.strength);
    const m = old[serial % Math.max(1, old.length)];
    if (m) {
      const j = serial % 4,
        v = m.phrase[j],
        sum = m.phrase.reduce((s, x) => s + x.beat, 0);
      const arc = (m.phrase.slice(0, j).reduce((s, x) => s + x.beat, 0) + 0.5 * v.beat) / sum;
      L.memoryNote = {
        id: m.id,
        j,
        pitch: v.pitch,
        distance: m.last - serial + j - 4,
        angle: sector(m) + 0.69 * arc,
        strength: m.strength,
      };
    }
    const a = 0.12 + (5.99 * (L.x - L.from)) / chamber.windowProfile.span;
    const rhythm = chamber.archive.fieldAt(1, a),
      ring = chamber.archive.fieldAt(3, a);
    L.feel.ratio = chamber.windowProfile.clamp(L.feel.ratio * (1 + 0.21 * rhythm - 0.12 * ring), 0.68, 1.42);
    L.feel.gate = chamber.windowProfile.clamp(L.feel.gate + 0.13 * ring, 0.04, 0.46);
    L.feel.answer = chamber.windowProfile.clamp(
      L.feel.answer + 0.24 * chamber.archive.fieldAt(2, a),
      0.1,
      0.84,
    );
    const next = pending.find((item) => !item.reserved);
    if (!next) return;
    next.reserved = true;
    L.echo = next;
    const { v } = L.echo;
    L.A = {
      ...L.A,
      lead: v.pitch,
    };
    L.feel.ratio = chamber.windowProfile.clamp(
      L.feel.ratio * (1 + (0.23 + 0.31 * L.echo.m.strength) * (v.beat - 1)),
      0.7,
      1.38,
    );
    L.feel.gate = chamber.time.blend(L.feel.gate, v.gate, 0.6);
    L.feel.answer = chamber.windowProfile.clamp(L.feel.answer + 0.15 * (v.beat - 1), 0.12, 0.82);
  }
  function arrange(L) {
    if (!L.echo) return;
    const { v } = L.echo;
    for (const h of L.hits)
      h.amp *= chamber.windowProfile.clamp(0.56 + 0.5 * v.accent + 0.2 * v.lock, 0.7, 1.17);
    for (const e of L.answers)
      e.index = Math.round(chamber.time.blend(e.index, v.answer, 0.34 + 0.42 * L.echo.m.strength));
  }
  function rewind(clear) {
    chamber.adaptation.reset();
    chamber.duets.rewind(clear);
    // Pausing keeps the current leg. Seeking discards the scheduler's
    // reservations, but unfinished echoes remain part of learned memory.
    for (const item of pending) item.reserved = !clear && chamber.time.leg?.echo === item;
    if (clear) {
      chamber.anticipation.reset();
      chamber.recurring.reset();
      recent.length = 0;
    }
    if (serial) chamber.archive.save(bank, serial);
  }
  function render() {
    chamber.recurring.render();
    if (!chamber.windowProfile.radial || !bank.length) return;
    for (const m of bank) {
      const live = !chamber.time.leg?.duet && chamber.time.leg?.echo?.m === m;
      const strength = m.strength;
      const a = (((m.id * 3) % 8) * chamber.windowProfile.tau) / 8 + 0.046;
      const seq4 = live ? m.current : m.phrase;
      const alpha = live ? 1 : Math.min(1, 1.22 * Math.sqrt(Math.max(0, strength - 0.038)));
      const widths = seq4.map((v) => v.beat),
        sum = widths.reduce((a, b) => a + b);
      let theta = a;
      seq4.forEach((v, j) => {
        const arc = (0.69 * widths[j]) / sum,
          active = live && j === chamber.time.leg.echo.j;
        const h =
          (0.052 + 0.008 * chamber.windowProfile.clamp(6 + v.pitch - seq4[0].pitch, 0, 12)) *
          (0.27 + 0.94 * Math.sqrt(strength));
        const point = (t, f) => {
          const z = Math.sin(chamber.ink.pi * t),
            b = theta + arc * t;
          return chamber.ink.rimPoint(
            b,
            1.148 + z * h * (0.42 + 0.58 * f),
            -0.23 + z * (0.04 * v.res + 0.06 * f * v.lock),
          );
        };
        const previousInk = chamber.ink.ink;
        const selected = chamber.time.leg?.memoryNote;
        const ringing = selected && selected.id === m.id && selected.j === j;
        const distance = ringing
          ? selected.distance
          : live
            ? j - chamber.time.leg.echo.j
            : m.last - serial + j - 4;
        chamber.ink.ink = chamber.temporal.timeInk(distance - chamber.temporal.epoch());
        const count = 2 + Math.floor(5 * strength);
        for (let i = 0; i < count; i++)
          chamber.ink.path(
            chamber.ink.seq(16, (t) => point(t, i / (count - 1))),
            i === count - 1 ? (active ? 2.8 : 0.55 + 1.4 * strength) : 0.57,
            alpha,
          );
        if (m.weave) {
          for (const sign of [-1, 1])
            chamber.ink.path(
              chamber.ink.seq(32, (t) =>
                point(t, 0.5 + sign * 0.48 * Math.cos(chamber.ink.pi * t * (1 + Math.min(3, m.weave)))),
              ),
              0.75 + 0.57 * strength,
              alpha,
            );
        }
        const ribs = Math.round((v.lock + 0.14 * m.weave) * (2 + count) * Math.sqrt(strength));
        for (let i = 1; i <= ribs; i++) {
          const t = i / (ribs + 1);
          chamber.ink.path([point(t, 0), point(t, 1)], 0.56, alpha);
        }
        if (active) {
          const t = chamber.time.leg.elapsed || 0,
            p = point(t, 1),
            b = theta + arc * t;
          chamber.ink.path([chamber.ink.rimPoint(b, 1.05, -0.23), p], 1.1);
          chamber.ink.dot(p, 4 + chamber.time.motion.pulse * 2, false);
          chamber.ink.dot(p, 1.8);
        }
        if (ringing)
          chamber.ink.dot(point(0.5, 1), 2 + 2 * Math.sin(chamber.ink.pi * chamber.temporal.epoch()), false);
        chamber.ink.ink = previousInk;
        theta += arc;
      });
    }
    chamber.temporal.tinted(joining ? joining.at - serial - chamber.temporal.epoch() : 0, drawJoin);
  }
  return {
    open,
    save,
    restore,
    snapshot,
    listen,
    complete,
    prepare,
    arrange,
    rewind,
    render,
    bank,
  };
}

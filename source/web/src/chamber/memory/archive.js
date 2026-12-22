export const archiveByteLimit = 256 * 1024;

export function createArchive(chamber) {
  // Persistent rest shape, independent of instantaneous pressure and velocity.
  // Deposit four smooth, localised crests in the sector of each returning motif.

  const key = 'prime-cursor.chamber.v9',
    N = 120;
  const blank = () =>
    Array.from(
      {
        length: 4,
      },
      () => Array(N).fill(0),
    );
  let target = blank(),
    form = blank(),
    last = null;
  const depth = [0, 0, 0, 0];
  function fade(bank) {
    const slots = Array(8).fill(null);
    for (const m of bank) slots[(m.id * 3) % 8] = m;
    for (let i = 0; i < N; i++) {
      const m = slots[Math.floor((i * 8) / N)];
      const keep = m ? 2 ** (-1 / (18 + 52 * m.strength)) : 0;
      for (const row of target) row[i] *= keep;
    }
  }
  function absorb(a, b, f) {
    const i = ((a.id * 3) % 8) * 15,
      j = ((b.id * 3) % 8) * 15;
    for (const row of target)
      for (let k = 0; k < 15; k++) {
        row[i + k] = chamber.time.blend(row[i + k], row[j + k], f);
        row[j + k] = 0;
      }
  }
  function recall(m) {
    const start = (((m.id * 3) % 8) * chamber.windowProfile.tau) / 8 + 0.046;
    const beats = m.current.reduce((s, v) => s + v.beat, 0);
    for (let l = 0; l < 4; l++) {
      const row = target[l];
      for (let i = 0; i < N; i++) {
        const a = (chamber.windowProfile.tau * i) / N;
        let theta = start,
          deposit = 0,
          weight = 0;
        for (let j = 0; j < 4; j++) {
          const v = m.current[j],
            width = (0.69 * v.beat) / beats;
          const phase = m.print[j][2 * l + 1],
            res = m.print[j][2 * l];
          const center = theta + width * (0.38 + 0.22 * phase);
          const d = Math.atan2(Math.sin(a - center), Math.cos(a - center));
          const window = Math.exp(-0.5 * (d / (0.085 + 0.024 * l + 0.045 * res)) ** 2);
          const tilt = (v.pitch - m.current[0].pitch) * 0.36 + (v.beat - 1) * 2;
          deposit +=
            window * (0.35 + 0.35 * phase + 0.3 * res) * Math.cos(11 * d + tilt + l * 0.87 + j * 1.47);
          weight += window;
          theta += width;
        }
        const depositRate = 0.17 + 0.32 * m.strength;
        const rate = depositRate * Math.min(1, weight);
        row[i] = chamber.windowProfile.clamp(
          row[i] * (0.998 - rate) + (depositRate * deposit) / Math.max(1, weight),
          -1,
          1,
        );
      }
    }
  }
  function step(restoring = false) {
    if (!restoring && (!chamber.synth.playing || chamber.ink.svg)) return;
    const now = chamber.synth.audio?.currentTime || 0;
    const f = restoring ? 0 : 1 - Math.exp(-chamber.windowProfile.clamp(now - (last ?? now), 0, 0.12) / 1.7);
    last = now;
    for (let l = 0; l < 4; l++) {
      let power = 0;
      for (let i = 0; i < N; i++) {
        const v = (form[l][i] += f * (target[l][i] - form[l][i]));
        power += v * v;
      }
      depth[l] = Math.tanh(5 * Math.sqrt(power / N));
    }
  }
  function fieldAt(l, a) {
    const t = ((((a / chamber.windowProfile.tau) % 1) + 1) % 1) * N,
      i = Math.floor(t),
      f = t - i;
    return chamber.time.blend(form[l][i % N], form[l][(i + 1) % N], f);
  }
  function encode(bank, serial) {
    return JSON.stringify({
      version: 10,
      echoes: chamber.echoes.save(),
      horizon: chamber.horizon.save(),
      adaptation: chamber.adaptation.save(),
      forecast: chamber.anticipation.save(),
      interference: chamber.recurring.save(),
      duets: chamber.duets.save(),
      evolution: chamber.evolution.save(),
      journeys: chamber.journeys.save(),
      rehearsal: chamber.rehearsal.save(),
      coupling: chamber.council.save(),
      outcomes: chamber.outcomes.save(),
      learning: chamber.foresight.save(),
      serial,
      bank: bank.map(({ id, phrase, print, count, last, strength, weave, fused }) => ({
        id,
        phrase,
        print,
        count,
        last,
        strength,
        weave,
        fused,
      })),
      target,
      form,
    });
  }
  function save(bank, serial) {
    try {
      localStorage.setItem(key, encode(bank, serial));
    } catch {}
  }
  function read(raw, bank) {
    try {
      if (raw === undefined)
        raw =
          localStorage.getItem(key) ??
          localStorage.getItem('prime-cursor.chamber.v8') ??
          localStorage.getItem('prime-cursor.chamber.v7') ??
          localStorage.getItem('prime-cursor.chamber.v6') ??
          localStorage.getItem('prime-cursor.chamber.v5') ??
          localStorage.getItem('prime-cursor.chamber.v4') ??
          localStorage.getItem('prime-cursor.chamber.v3') ??
          localStorage.getItem('prime-cursor.chamber.v2') ??
          localStorage.getItem('prime-cursor.chamber.v1');
      if (!raw || raw.length > archiveByteLimit || new TextEncoder().encode(raw).length > archiveByteLimit)
        return null;
      const s = JSON.parse(raw);
      const arr = (v, n, test) => Array.isArray(v) && v.length === n && v.every(test);
      const num = (x, a, b) => Number.isFinite(x) && x >= a && x <= b;
      const integer = (x, max) => Number.isSafeInteger(x) && num(x, 0, max);
      const field = (f) => arr(f, 4, (r) => arr(r, N, (v) => num(v, -1, 1)));
      const voice = (p) => arr(p, 13, (v) => num(v, 0, 1.001));
      const note = (v) =>
        integer(v.pitch, 20) &&
        integer(v.answer, 20) &&
        num(v.beat, 0.5, 1.6) &&
        num(v.gate, 0, 0.5) &&
        num(v.accent, 0, 3) &&
        num(v.lock, 0, 1.001) &&
        num(v.res, 0, 1.001);
      if (
        !integer(s.version, 10) ||
        s.version === 0 ||
        !integer(s.serial, 1e12) ||
        !Array.isArray(s.bank) ||
        new Set(s.bank.map((m) => m.id)).size !== s.bank.length ||
        s.bank.length > 8 ||
        !s.bank.every(
          (m, i) =>
            integer(m.id, 7) &&
            (s.version === 1 ||
              (num(m.strength, 0, 1) && integer(m.weave, 6) && integer(m.fused, s.serial))) &&
            integer(m.count, s.serial) &&
            integer(m.last, s.serial) &&
            arr(m.phrase, 4, note) &&
            arr(m.print, 4, voice),
        ) ||
        !field(s.target)
      )
        return null;
      // Validate every reference before restoring a single model. A missing
      // or stale motif cannot own a pending variation.
      if (s.version === 10) {
        const { rest, recent, pending, joining } = s.echoes;
        const has = (id) => s.bank.some((m) => m.id === id);
        if (
          !field(s.form) ||
          !integer(rest, s.serial + 7) ||
          !Array.isArray(recent) ||
          recent.length > Math.min(s.serial, 4) ||
          !recent.every(
            (r) =>
              voice(r.print) &&
              integer(r.pitch, 20) &&
              (r.answer === undefined || integer(r.answer, 20)) &&
              num(r.beat, 0.001, 60) &&
              num(r.gate, 0, 0.5) &&
              num(r.accent, 0, 3),
          ) ||
          (pending !== null &&
            (!has(pending.id) || !integer(pending.first, 3) || !arr(pending.variation, 4, note))) ||
          (joining !== null &&
            (!integer(joining.at, s.serial) ||
              s.serial - joining.at >= 6 ||
              !integer(joining.from, 7) ||
              has(joining.from) ||
              !has(joining.to)))
        )
          return null;
      }
      if (s.version === 1)
        for (const m of s.bank) {
          m.strength = (0.36 + 0.58 * (1 - Math.exp(-m.count * 0.55))) * 2 ** (-(s.serial - m.last) / 45);
          m.weave = 0;
          m.fused = 0;
        }
      chamber.horizon.restore(s.horizon);
      chamber.adaptation.restore(s.adaptation);
      chamber.anticipation.restore(s.forecast);
      chamber.recurring.restore(s.interference, s.serial);
      chamber.journeys.restore(s.journeys);
      chamber.duets.restore(s.duets);
      chamber.evolution.restore(s.evolution);
      chamber.evolution.breed();
      chamber.rehearsal.restore(s.rehearsal);
      chamber.council.restore(s.coupling);
      chamber.outcomes.restore(s.outcomes);
      chamber.foresight.restore(s.learning);
      target = s.target;
      form = s.version === 10 ? s.form : target.map((row) => row.slice());
      bank.splice(0, bank.length, ...s.bank);
      chamber.echoes.restore(s.version === 10 ? s.echoes : null);
      step(true);
      return s.serial;
    } catch {
      return null;
    }
  }
  return {
    fade,
    absorb,
    recall,
    step,
    fieldAt,
    depth,
    save,
    read,
    encode,
  };
}

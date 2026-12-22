export function createDuets(chamber) {
  // Each partnership follows the twelve-gap cycle shared by a four-note
  // motif and six geometric steps. Keep a reference to the tested track
  // throughout playback, even when a population slot later changes.

  let pool = [],
    current = null,
    index = 0,
    wait = 0;
  function note(v) {
    return {
      pitch: v.pitch,
      answer: v.answer,
      accent: chamber.windowProfile.clamp(v.accent, 0.55, 1.16),
      gate: chamber.windowProfile.clamp(v.gate, 0.06, 0.43),
      beat: chamber.windowProfile.clamp(v.beat, 0.65, 1.36),
    };
  }
  function progeny(parents, track, rand) {
    const seeds = chamber.echoes.bank.slice().sort((a, b) => b.strength - a.strength);
    if (!seeds.length && !pool.length) return null;
    const source = (id, i) => {
      const family = pool.filter((x) => x.slot === id);
      if (family.length) return family[0].phrase;
      if (pool.length && (!seeds.length || rand() < 0.45))
        return pool[Math.floor(rand() * pool.length)].phrase;
      return seeds[i % seeds.length].phrase;
    };
    const a = source(parents[0], 0),
      b = source(parents[1], 1);
    const shift = a[0].pitch - b[0].pitch,
      mutate = 1 + Math.floor(rand() * 3);
    const phrase = a.map((_, j) => {
      const v = note(j < 2 ? a[j] : b[j]);
      const bend = track[j][0] - track[(j + 4) % 6][3];
      v.pitch = chamber.windowProfile.clamp(
        v.pitch + (j < 2 ? 0 : shift) + (j === mutate ? (rand() < 0.5 ? -1 : 1) : 0),
        1,
        15,
      );
      v.answer = chamber.windowProfile.clamp(v.answer + Math.round(1.6 * track[j][2]), 1, 18);
      v.gate = chamber.windowProfile.clamp(v.gate + 0.08 * bend, 0.06, 0.43);
      v.accent = chamber.windowProfile.clamp(
        v.accent + 0.18 * track[j][1] + (j === mutate ? 0.09 : 0),
        0.55,
        1.16,
      );
      v.beat = chamber.windowProfile.clamp(v.beat + 0.11 * bend, 0.65, 1.36);
      return v;
    });
    if (phrase.every((v) => v.pitch === phrase[0].pitch)) phrase[2].pitch += 2;
    return phrase;
  }
  function strength(phrase, legs) {
    const spread = new Set(phrase.map((v) => v.pitch)).size;
    const leaps = phrase.reduce(
      (n, v, i) => n + Math.max(0, Math.abs(v.pitch - phrase[(i + 1) % 4].pitch) - 5),
      0,
    );
    const accents = phrase.map((v) => v.accent),
      range = Math.max(...accents) - Math.min(...accents);
    let clarity = 0;
    for (const s of legs) {
      const a = s.variant,
        mean = a.reduce((n, v) => n + v, 0) / a.length;
      const variance = a.reduce((n, v) => n + (v - mean) ** 2, 0) / a.length;
      clarity += Math.min(1, Math.sqrt(variance) / (mean + 0.000001));
    }
    return chamber.windowProfile.clamp(
      (0.32 * spread) / 4 + 0.22 * Math.min(1, range * 4) + (0.46 * clarity) / legs.length - 0.04 * leaps,
      0,
      1,
    );
  }
  function welcome(child, slot, fitness) {
    pool = pool.filter((p) => p.slot !== slot);
    pool.push({
      phrase: child.phrase,
      track: child.track,
      slot,
      fitness,
      id: child.id,
    });
    pool.sort((a, b) => b.fitness - a.fitness);
    pool = pool.slice(0, 6);
    if (!current) wait = 0;
  }
  function schedule(L) {
    if (L.duet || !pool.length || !chamber.acoustics.roomOn || !chamber.skin.enabled) return;
    if (!current) {
      if (wait > 0) {
        wait--;
        return;
      }
      current = {
        pair: pool[index++ % pool.length],
        step: 0,
      };
    }
    const { pair, step } = current,
      v = pair.phrase[step % 4];
    L.duet = {
      pair,
      step,
    };
    L.A = {
      ...L.A,
      lead: v.pitch,
    };
    L.feel.gate = v.gate;
    L.feel.answer = chamber.windowProfile.clamp(0.5 + 0.28 * (v.beat - 1), 0.22, 0.78);
    if (++current.step === 12) {
      current = null;
      wait = 6;
    }
  }
  function arrange(L) {
    if (!L.duet) return;
    const v = L.duet.pair.phrase[L.duet.step % 4];
    L.hits.forEach((h) => (h.amp = chamber.windowProfile.clamp(h.amp * v.accent, 0.15, 1.15)));
    L.answers.forEach((e) => (e.index = v.answer));
  }
  function guide() {
    if (!chamber.time.leg?.duet || !chamber.skin.enabled || !chamber.acoustics.roomOn) return null;
    const { pair, step } = chamber.time.leg.duet;
    return {
      target: pair.track[step % 6],
      weight: chamber.windowProfile.clamp(0.28 + pair.fitness, 0.28, 0.68),
    };
  }
  function valid(p) {
    const range = (v, a, b) => Number.isFinite(v) && v >= a && v <= b;
    return (
      Array.isArray(p) &&
      p.length === 4 &&
      p.every(
        (v) =>
          v &&
          Number.isInteger(v.pitch) &&
          range(v.pitch, 0, 20) &&
          Number.isInteger(v.answer) &&
          range(v.answer, 0, 20) &&
          range(v.gate, 0.05, 0.45) &&
          range(v.beat, 0.6, 1.4) &&
          range(v.accent, 0.5, 1.2),
      )
    );
  }
  function restore(x) {
    if (!Array.isArray(x) || x.length > 6) return;
    pool = x.filter(
      (p) =>
        p &&
        valid(p.phrase) &&
        Number.isInteger(p.slot) &&
        p.slot >= 0 &&
        p.slot < 16 &&
        Number.isFinite(p.fitness) &&
        Math.abs(p.fitness) < 2 &&
        Number.isSafeInteger(p.id) &&
        Array.isArray(p.track) &&
        p.track.length === 6 &&
        p.track.every(
          (r) =>
            Array.isArray(r) && r.length === 4 && r.every((n) => Number.isFinite(n) && Math.abs(n) <= 0.721),
        ),
    );
  }
  function rewind(clear) {
    if (clear) {
      current = null;
      wait = 0;
      return;
    }
    const future = chamber.time.queue.slice(1).find((L) => L.duet);
    if (future)
      current = {
        ...future.duet,
      };
  }
  return {
    progeny,
    strength,
    welcome,
    schedule,
    arrange,
    guide,
    rewind,
    valid,
    restore,
    save: () => pool,
  };
}

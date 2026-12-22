export function createInterplay(chamber) {
  // Layer order: surface, modular walk, sieve, prime ring.
  // Average the signed work separately from vibration shared across a link.

  const layers = Array.from(
    {
      length: 4,
    },
    () => ({
      flow: 0,
      res: 0,
      cross: 0,
      lock: 0,
      gain: 1,
      cents: 0,
      base: 0,
      surge: 0,
    }),
  );
  const bands = [],
    returns = [],
    weights = chamber.synth.notes.map(() => 1);
  let last = -1;
  function insert(destination, i = 0) {
    const g = chamber.synth.audio.createGain();
    g.connect(chamber.beats.route(destination, i));
    return g;
  }
  function init() {
    chamber.beats.init();
    [
      null,
      chamber.spatial.space.drums,
      chamber.spatial.space.answer,
      chamber.spatial.space.lead,
      chamber.spatial.space.answer2,
    ].forEach((p, i) => returns.push(p && insert(p, i === 4 ? 2 : i)));
  }
  function band(o, i) {
    const g = insert(chamber.spatial.space.bands[i]);
    bands.push({
      o,
      g,
    });
    return g;
  }
  function tuneNode(o, i) {
    o.detune.value = layers[i].cents;
  }
  // Compress the projected level so quiet sounds still shape articulation.
  function coloration(room) {
    return room ? (2 * room.brightness - 1) * Math.sqrt(room.level) : 0;
  }
  function step() {
    if (!chamber.synth.audio || !chamber.synth.playing || chamber.ink.svg) return;
    const now = chamber.synth.audio.currentTime,
      dt = last < 0 ? 0 : chamber.windowProfile.clamp(now - last, 0, 0.1);
    last = now;
    const active = [true, chamber.ink.orbit, chamber.ink.graph, true],
      sum = layers.map(() => [0, 0, 0, 0, 0]);
    if (chamber.time.running && chamber.acoustics.roomOn && chamber.skin.enabled)
      for (const site of chamber.exchange.data) {
        site.paths.forEach((r, k) => {
          const [a, b] = chamber.exchange.pairs[k];
          if (!active[a] || !active[b]) return;
          const local =
            1 + 5 * Math.pow(0.5 + 0.5 * Math.cos(site.a - chamber.ink.angle(chamber.crests.cursor)), 5);
          const flux = Math.tanh(r.power / (a ? 32 : 420));
          const resonance = r.coupled * Math.tanh(r.activity / (a ? 36 : 460));
          for (const i of [a, b]) {
            const v = sum[i];
            v[0] += local * (i === b ? flux : -flux);
            v[1] += local * resonance;
            v[2] += local * r.overlap * r.coupled;
            v[3] += local * r.lock * r.coupled;
            v[4] += local;
          }
        });
      }
    const glide = 1 - Math.exp(-dt / 0.115);
    layers.forEach((v, i) => {
      const s = sum[i];
      ['flow', 'res', 'cross', 'lock'].forEach((key, j) => {
        const goal = Math.tanh(([2.8, 1.6, 2, 3][j] * s[j]) / (s[4] || 1));
        v[key] += glide * (goal - v[key]);
      });
      const drive = v.flow + 0.7 * v.cross + 0.4 * v.res;
      v.base += (drive - v.base) * (1 - Math.exp(-dt / 0.82));
      v.surge = Math.tanh(3 * (drive - v.base)) * Math.min(1, 3 * v.res);
      v.gain =
        1 +
        0.064 * chamber.adaptation.music[i] +
        0.095 * chamber.anticipation.drive[i] +
        0.32 * Math.tanh(0.75 * v.flow + 0.6 * v.cross - 0.58 * v.lock + 1.6 * v.surge);
    });
    const [shell, drum, reply, lead] = layers;
    // Independent bends converge on the same tuning as coherence grows.
    const common = 14 * shell.cross + 12 * lead.flow + 33 * lead.surge;
    layers.forEach((v, i) => {
      v.cents = chamber.time.blend(
        chamber.windowProfile.clamp(
          (i === 1 ? 190 : 50) * v.flow + 24 * v.cross - 17 * v.res + 52 * v.surge,
          -170,
          170,
        ),
        common,
        v.lock,
      );
      if (i) returns[i].gain.setTargetAtTime(v.gain, now, 0.04);
    });
    returns[4].gain.setTargetAtTime(reply.gain, now, 0.04);
    // Rebalance existing zeta bands around the lead. Favour fifths and
    // octaves under lock, upper or lower registers under interference.
    const root = chamber.synth.notes[chamber.time.leg?.A.lead ?? 0];
    const pitchGains = chamber.equalizer?.pitchGains;
    const room = chamber.equalizer?.ambient;
    // A brief pitch inflection survives even in a single-note chord.
    const bend = 22 * coloration(room) + 48 * (room?.onset ?? 0);
    let norm = 0,
      total = 0;
    bands.forEach(({ o }, i) => {
      const d = (chamber.synth.notes[i] - root + 48) % 12,
        register = chamber.synth.notes[i] / 24 - 1;
      const affinity = d === 0 ? 1 : d === 7 || d === 5 ? 0.78 : -0.68;
      weights[i] =
        2 **
        ((0.5 * chamber.anticipation.drive[0] + 0.32 * chamber.adaptation.music[0]) * register +
          0.42 * chamber.beats.field(0, (chamber.windowProfile.tau * i) / chamber.synth.notes.length) +
          1.5 * chamber.archive.fieldAt(0, (chamber.windowProfile.tau * i) / chamber.synth.notes.length) +
          shell.lock * affinity +
          register * (shell.cross + 0.55 * reply.flow) +
          0.48 * shell.res * Math.cos((d * chamber.ink.pi) / 3));
      // Apply the per-zero projection once, before normalizing the chord.
      weights[i] *= pitchGains?.[i] ?? 1;
      const w = chamber.time.motion.bands?.[i] ?? 1;
      total += w * w;
      norm += (weights[i] * w) ** 2;
      o.detune.setTargetAtTime(
        shell.cents + (1 - shell.lock) * 14 * register * shell.cross + bend,
        now,
        0.065,
      );
    });
    const scale = Math.sqrt(total / (norm || 1));
    bands.forEach(({ g }, i) => {
      weights[i] = chamber.windowProfile.clamp(weights[i] * scale, 0.24, 2.5) * shell.gain;
      g.gain.setTargetAtTime(weights[i], now, 0.065);
    });
  }
  // Commit timing once per prime gap, before spatial and audio scheduling.
  function phrase() {
    const room = chamber.equalizer?.ambient;
    const color = coloration(room);
    const attack = room?.onset ?? 0;
    const texture = room ? room.level * (2 * room.texture - 1) : 0;
    const [s, d, r, l] = layers,
      lock = (d.lock + r.lock + l.lock) / 3;
    return {
      ratio: chamber.windowProfile.clamp(
        1 -
          0.07 * chamber.anticipation.drive[1] -
          0.065 * chamber.beats.field(1, chamber.ink.angle(chamber.crests.cursor)) -
          0.08 * d.flow -
          0.09 * l.res -
          0.12 * d.surge +
          0.12 * lock -
          0.06 * s.cross,
        0.76,
        1.24,
      ),
      swing:
        chamber.windowProfile.clamp(
          0.22 * d.cross + 0.17 * d.res - 0.1 * r.flow + 0.18 * attack + 0.09 * texture,
          -0.14,
          0.29,
        ) * (1 - lock),
      answer: chamber.windowProfile.clamp(
        0.5 +
          0.085 * chamber.anticipation.drive[2] +
          0.09 * chamber.beats.field(2, chamber.ink.angle(chamber.crests.cursor)) +
          0.21 * r.cross -
          0.25 * lock +
          0.1 * r.flow +
          0.16 * color -
          0.18 * attack,
        0.16,
        0.8,
      ),
      gate: chamber.windowProfile.clamp(
        0.25 -
          0.065 * chamber.anticipation.drive[3] +
          0.065 * chamber.beats.field(3, chamber.ink.angle(chamber.crests.cursor)) -
          0.16 * l.res -
          0.1 * l.cross +
          0.13 * lock +
          0.1 * texture +
          0.16 * attack,
        0.05,
        0.44,
      ),
      shift:
        (r.res > 0.14 ? Math.round(2 * r.flow - 1.5 * r.cross + 2 * r.surge) : 0) +
        Math.round(6 * color + 2 * attack),
      lock,
    };
  }
  function shiftHarmony(L, t, at, first) {
    bands.forEach(({ o }, i) => {
      const hz =
        110 *
        2 ** (chamber.synth.notes[i] / 12) *
        chamber.temporal.pitchRatio(chamber.temporal.bandTime(i, t, L));
      if (first) o.frequency.setValueAtTime(hz, at);
      else o.frequency.exponentialRampToValueAtTime(hz, at);
    });
  }
  function clearTime(now) {
    bands.forEach(({ o }, i) => {
      o.frequency.cancelScheduledValues(now);
      o.frequency.setTargetAtTime(110 * 2 ** (chamber.synth.notes[i] / 12), now, 0.02);
    });
  }
  return {
    layers,
    init,
    step,
    band,
    returns,
    tuneNode,
    phrase,
    weights,
    shiftHarmony,
    clearTime,
  };
}

export function createTemporal(chamber) {
  // One signed coordinate per prime gap. The fractional part is the audio
  // clock's progress through that gap. The ratio is reciprocal across zero.
  function shiftCents(d) {
    return (200 * d) / (2 + Math.abs(d));
  }
  function pitchRatio(d) {
    return 2 ** (shiftCents(d) / 1200);
  }
  function timeInk(d) {
    const v = shiftCents(d) / 200;
    if (!v) return chamber.ink.dark ? '#FFFFFF' : '#1E1E1E';
    const amount = Math.abs(v),
      base = chamber.ink.dark ? 255 : 30;
    const near = chamber.ink.dark
      ? v < 0
        ? [255, 170, 119]
        : [107, 230, 255]
      : v < 0
        ? [229, 93, 28]
        : [0, 144, 187];
    const far = chamber.ink.dark
      ? v < 0
        ? [255, 56, 67]
        : [79, 123, 255]
      : v < 0
        ? [203, 12, 41]
        : [37, 49, 209];
    return (
      '#' +
      near
        .map((c, i) =>
          Math.round(chamber.time.blend(base, chamber.time.blend(c, far[i], amount), Math.sqrt(amount)))
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')
    );
  }
  function tinted(t, fn) {
    const old = chamber.ink.ink;
    chamber.ink.ink = timeInk(t);
    try {
      fn();
    } finally {
      chamber.ink.ink = old;
    }
  }
  const epoch = () => {
    const t = chamber.time.leg?.elapsed || 0;
    return t;
  };
  let grid = null;
  function scoreTime(x) {
    if (chamber.windowProfile.elliptic || !chamber.score.automatic)
      return (x - chamber.crests.cursor) / Math.max(1, Math.log(Math.max(chamber.crests.cursor, 3)));
    if (!grid) {
      grid = new Float64Array(chamber.score.limit + 1);
      let n = 2,
        k = 0;
      for (let j = 3; j <= chamber.score.limit; j++)
        if (chamber.score.passes(j) || j === chamber.score.limit) {
          for (let m = n; m <= j; m++) grid[m] = k + (m - n) / (j - n);
          n = j;
          k++;
        }
    }
    const pos = (v) => {
      v = chamber.windowProfile.clamp(v, 2, chamber.score.limit);
      const i = Math.floor(v);
      return chamber.time.blend(grid[i], grid[Math.min(chamber.score.limit, i + 1)], v - i);
    };
    if (!chamber.time.leg) return pos(x) - pos(chamber.crests.cursor);
    if (x > chamber.time.leg.x && x < chamber.time.leg.y) {
      const y = (x - chamber.time.leg.x) / (chamber.time.leg.y - chamber.time.leg.x);
      return 0.12 + 0.88 * (0.5 - Math.sin(Math.asin(1 - 2 * y) / 3)) - epoch();
    }
    return pos(x) - pos(chamber.time.leg.x) - epoch();
  }
  function bandTime(i, t = epoch(), L = chamber.time.leg) {
    if (!L) return 0;
    const f = chamber.transport.morphAt(t),
      a = (1 - f) * L.A.chord[i] ** 2,
      b = f * L.B.chord[i] ** 2;
    return (a + b > 1e-12 ? b / (a + b) : f) - t;
  }
  function eventTime(e, L, t) {
    return (e.at + e.duration * (e.type == null ? 0.14 : 0.06)) / L.duration - t;
  }
  // Modulate the underlying frequency independently of elastic detuning.
  function temporalRamp(param, start, end, L, delta, base) {
    for (let j = 0; j <= 24; j++) {
      const u = j / 24,
        time = chamber.time.blend(start, end, u);
      const f = base(u) * pitchRatio(delta((time - L.begin) / L.duration));
      if (!j) param.setValueAtTime(f, time);
      else param.exponentialRampToValueAtTime(f, time);
    }
  }
  // Two soft spatial notes expose the remembered and predicted sides of
  // the timeline. No unapproved candidate is routed to these oscillators.
  function timeVoices(L, when) {
    const end = L.end;
    if (end - when < 0.018) return;
    for (const sign of [-1, 1]) {
      const remembered = sign < 0 ? L.memoryNote : null;
      if (sign < 0 && !remembered) continue;
      const env = chamber.synth.audio.createGain(),
        o = chamber.synth.audio.createOscillator(),
        pan = chamber.spatial.panner();
      const d = remembered ? remembered.distance : 1;
      const hz = 110 * 2 ** (chamber.synth.notes[remembered ? remembered.pitch : L.B.lead] / 12);
      const point = remembered
        ? chamber.ink.rimPoint(remembered.angle, 1.16, -0.22)
        : chamber.spatial.sceneLoc(L.y, 1.05, -0.18, L.from);
      chamber.spatial.vectorParams(pan, 'position', point, when, 'place');
      temporalRamp(
        o.frequency,
        when,
        end,
        L,
        (t) => d - t,
        () => hz,
      );
      env.gain.setValueAtTime(0, when);
      const max = remembered ? remembered.strength * 0.111 : 0.089;
      const { ref, tap } = chamber.beats.pair(o, env, sign, hz, when, end, d, L);
      tap.gain.setValueAtTime(0, when);
      for (let k = 1; k <= 24; k++) {
        const u = k / 24;
        const shape =
          k === 24 ? 0 : Math.sin(chamber.ink.pi * u) * (remembered ? 1 - 0.4 * u : 0.5 + 0.5 * u);
        env.gain.linearRampToValueAtTime(max * shape, chamber.time.blend(when, end, u));
        tap.gain.linearRampToValueAtTime(9 * max * shape, chamber.time.blend(when, end, u));
      }
      o.connect(env).connect(pan);
      const item = {
        kind: 'time',
        env,
        nodes: [o, ref],
        L,
        pan,
        point,
      };
      chamber.time.strikes.push(item);
      o.start(when);
      o.stop(end + 0.005);
      o.onended = () => {
        env.disconnect();
        pan.disconnect();
        chamber.time.strikes = chamber.time.strikes.filter((s) => s !== item);
      };
    }
  }
  return {
    tinted,
    epoch,
    pitchRatio,
    bandTime,
    temporalRamp,
    eventTime,
    timeInk,
    timeVoices,
    scoreTime,
  };
}

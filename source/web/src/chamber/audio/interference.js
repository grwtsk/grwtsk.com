export function createBeats(chamber) {
  // Multiply actual waveforms. The low-pass rejects the sum tone and retains
  // the difference, including the phase accumulated during each glissando.

  let lead,
    streams = [],
    last = 0;
  const modes = [0, 1, 2, 3].map(() => ({
    x: 0,
    y: 0,
    power: 0,
  }));
  function gain(v) {
    const n = chamber.synth.audio.createGain();
    n.gain.value = v;
    return n;
  }
  function low(hz) {
    const n = chamber.synth.audio.createBiquadFilter();
    n.type = 'lowpass';
    n.frequency.value = hz;
    n.Q.value = -3;
    return n;
  }
  function init() {
    lead = gain(0.48);
    streams = [-1, 1].map((sign) => {
      const input = gain(1),
        out = low(112),
        slow = low(4),
        meter = chamber.synth.audio.createAnalyser(),
        fast = chamber.synth.audio.createAnalyser();
      input.connect(low(112)).connect(out);
      out.connect(slow).connect(meter);
      out.connect(fast);
      fast.fftSize = 2048;
      meter.fftSize = 256;
      return {
        input,
        out,
        meter,
        fast,
        sign,
        data: new Float32Array(2048),
        small: new Float32Array(256),
        level: 0,
        value: 0,
        speed: 0,
      };
    });
  }
  function route(dest, i) {
    const channel = gain(1);
    channel.connect(dest);
    // Opposite polarities let one layer bloom as another recedes.
    const mix = [
      [0.16, 0.12],
      [-0.15, 0.2],
      [0.21, -0.14],
      [-0.13, -0.17],
    ][i];
    streams.forEach((s, k) => s.out.connect(gain(mix[k])).connect(channel.gain));
    return channel;
  }
  function pair(o, env, sign, hz, when, end, d, L) {
    const s = streams[sign < 0 ? 0 : 1],
      ref = chamber.synth.audio.createOscillator(),
      product = gain(0);
    ref.frequency.value = hz;
    ref.connect(gain(0.46)).connect(env);
    ref.connect(product.gain);
    lead.connect(product.gain);
    // The same amplitude envelope gates the detector and audible pair.
    const tap = gain(0);
    o.connect(tap);
    tap.connect(product).connect(s.input);
    ref.start(when);
    ref.stop(end + 0.005);
    ref.onended = () => {
      lead.disconnect(product.gain);
      ref.disconnect();
      product.disconnect();
      tap.disconnect();
    };
    return {
      ref,
      tap,
    };
  }
  function step() {
    if (chamber.ink.svg || !chamber.synth.audio || !streams.length) return;
    const now = chamber.synth.audio.currentTime,
      dt = chamber.windowProfile.clamp(now - last, 0, 0.12);
    last = now;
    const live =
      chamber.synth.playing && chamber.time.running && chamber.acoustics.roomOn && chamber.skin.enabled;
    for (const s of streams) {
      s.fast.getFloatTimeDomainData(s.data);
      s.meter.getFloatTimeDomainData(s.small);
      let power = 0,
        slope = 0;
      for (let i = 1; i < s.data.length; i++) {
        power += s.data[i] ** 2;
        slope += (s.data[i] - s.data[i - 1]) ** 2;
      }
      const rms = Math.sqrt(power / s.data.length),
        hz = (chamber.synth.audio.sampleRate / chamber.windowProfile.tau) * Math.sqrt(slope / (power + 1e-9));
      const glide = 1 - Math.exp(-dt / 0.075);
      s.level += glide * ((live ? Math.tanh(2.8 * rms) : 0) - s.level);
      s.speed += glide * (chamber.windowProfile.clamp(hz / 42, 0, 1) - s.speed);
      s.value = live ? Math.tanh(1.85 * s.small[255]) : 0;
    }
    const [p, f] = streams;
    modes.forEach((m, i) => {
      const a = 0.61 * i,
        b = 1.24 + 0.77 * i;
      const u = p.value + 0.65 * p.level,
        v = f.value + 0.65 * f.level;
      m.x = 0.63 * (u * Math.cos(a) + v * Math.cos(b));
      m.y = 0.63 * (u * Math.sin(a) - v * Math.sin(b));
      m.power = Math.min(1, Math.hypot(m.x, m.y) + 0.22 * (p.level + f.level));
    });
  }
  function field(i, a) {
    const m = modes[i],
      t = (i + 2) * a;
    return Math.tanh(m.x * Math.cos(t) + m.y * Math.sin(t));
  }
  function render(curve, axis, close = false) {
    if (
      !chamber.time.leg ||
      !chamber.windowProfile.radial ||
      !chamber.synth.playing ||
      !chamber.acoustics.roomOn ||
      !chamber.skin.enabled
    )
      return;
    for (const s of streams) {
      if (s.level < 0.018) continue;
      const past = s.sign < 0,
        d = past ? chamber.time.leg.memoryNote?.distance : 1;
      if (d == null) continue;
      const center = past ? chamber.time.leg.memoryNote.angle : chamber.ink.angle(chamber.time.leg.y);
      chamber.temporal.tinted(d - chamber.temporal.epoch(), () => {
        for (let i = 0; i < (close ? 1 : 4); i++) {
          if ((i === 1 && !chamber.ink.orbit) || (i === 2 && !chamber.ink.graph)) continue;
          const width = 0.36 + 0.56 * s.level,
            n = 2 + Math.floor(7 * s.speed);
          function strand(t, side) {
            const a = center + t * width,
              h = field(i, a),
              b = side * (0.006 + 0.038 * s.level) * (1 - t * t);
            if (!i) {
              const p = curve.getPoint(0.49 + 0.18 * t + 0.07 * h + b * 1.7);
              return chamber.ink.polar(a, chamber.skin.radius(a, p.x, p.y) + 0.003, p.y).add(axis);
            }
            const r = [0, 0.465, 0.55, 1.05][i],
              y = [0, -0.17, -0.065, -0.23][i];
            return chamber.frameBody.hoop(i - 1, a, r + b, y + 0.049 * h);
          }
          for (const side of [-1, 1])
            chamber.ink.path(
              chamber.ink.seq(36, (u) => strand(2 * u - 1, side)),
              0.55 + 2 * modes[i].power,
              0.28 + 0.7 * s.level,
            );
          for (let j = -n; j <= n; j++)
            chamber.ink.path(
              [strand(j / (n + 1), -1), strand(j / (n + 1), 1)],
              0.55 + 1.4 * Math.abs(s.value),
              0.22 + 0.68 * s.level,
            );
        }
      });
    }
  }
  return {
    init,
    route,
    pair,
    step,
    field,
    render,
    modes,
    streams: () => streams,
    get lead() {
      return lead;
    },
  };
}

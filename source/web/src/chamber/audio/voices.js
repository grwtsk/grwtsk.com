export function createSynth(chamber) {
  const session = {};
  // Map log height into four octaves of A major pentatonic.
  // Partial powers accumulate by pitch. Phase follows the same log(x)
  // used in the wave. No musical feedback enters the detector.
  const notes = Array.from(
    {
      length: 21,
    },
    (_, i) => 12 * Math.floor(i / 5) + [0, 2, 4, 7, 9][i % 5],
  );
  function pitchBins(z) {
    const octaves = Math.log2(z.at(-1) / z[0]);
    return z.map((g) => {
      const s = (48 * Math.log2(g / z[0])) / octaves;
      return notes.reduce((best, v, i) => (Math.abs(v - s) < Math.abs(notes[best] - s) ? i : best), 0);
    });
  }
  const zPitch = new Uint8Array(),
    ePitch = pitchBins(chamber.windowProfile.curveZeros);
  session.audio = null;
  session.playing = false;
  session.chosen = false;
  session.voices = [];
  session.output = undefined;
  session.stopTimer = undefined;
  function chord() {
    const levels = chamber.windowProfile.frame?.energy.slice() ?? new Float64Array(notes.length);
    const u = Math.log(chamber.crests.cursor);
    if (chamber.windowProfile.elliptic)
      for (const i of chamber.windowProfile.active) {
        const power = chamber.windowProfile.weights[i] ** 2;
        levels[ePitch[i]] += power * (0.55 - 0.45 * Math.cos(chamber.windowProfile.Z[i] * u));
      }
    let sum = 0;
    for (let j = 0; j < levels.length; j++) {
      levels[j] = Math.sqrt(levels[j]) * 2 ** (-notes[j] / 32);
      sum += levels[j] ** 2;
    }
    if (sum > 0) for (let j = 0; j < levels.length; j++) levels[j] /= Math.sqrt(sum);
    return levels;
  }
  function tune() {
    if (chamber.time.running || !session.playing || !session.audio) return;
    const levels = chord(),
      now = session.audio.currentTime;
    session.voices.forEach((gain, i) => gain.setTargetAtTime(levels[i], now, 0.035));
  }
  function sound(on) {
    session.chosen = true;
    if (!window.AudioContext && !window.webkitAudioContext) return;
    if (!session.audio) {
      session.audio = new (window.AudioContext || window.webkitAudioContext)();
      session.output = session.audio.createGain();
      session.output.gain.value = 0;
      chamber.spatial.createSpace();
      chamber.interplay.init();
      session.voices = notes.map((s, i) => {
        const o = session.audio.createOscillator(),
          g = session.audio.createGain();
        o.frequency.value = 110 * 2 ** (s / 12);
        g.gain.value = 0;
        o.connect(g).connect(chamber.interplay.band(o, i));
        o.start();
        return g.gain;
      });
    }
    clearTimeout(session.stopTimer);
    session.playing = on;
    if (on) {
      session.audio.resume().catch(() => {
        session.playing = false;
        session.chosen = false;
      });
      tune();
    }
    session.output.gain.setTargetAtTime(
      on && !chamber.time.muted ? 0.085 : 0,
      session.audio.currentTime,
      0.025,
    );
    if (!on)
      session.stopTimer = setTimeout(() => {
        if (!session.playing) session.audio.suspend();
      }, 240);
  }
  return Object.assign(session, {
    notes,
    zPitch,
    ePitch,
    sound,
    tune,
  });
}

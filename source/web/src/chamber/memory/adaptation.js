export function createAdaptation(chamber) {
  const zero = () => [0, 0, 0, 0],
    shape = zero(),
    music = zero();
  let meter,
    last = 0,
    stats = [];
  const samples = new Float32Array(1024);
  function monitor(node) {
    meter = chamber.synth.audio.createAnalyser();
    meter.fftSize = samples.length;
    node.connect(meter);
  }
  function reset() {
    chamber.horizon.reset();
    shape.fill(0);
    music.fill(0);
  }
  function step() {
    if (!chamber.synth.audio || chamber.ink.svg) return;
    const now = chamber.synth.audio.currentTime,
      dt = chamber.windowProfile.clamp(now - last, 0, 0.1);
    last = now;
    const active =
      chamber.time.running &&
      chamber.synth.playing &&
      !chamber.time.muted &&
      chamber.skin.enabled &&
      chamber.ink.orbit &&
      chamber.ink.graph &&
      chamber.acoustics.roomOn &&
      chamber.time.leg?.forecast &&
      meter;
    const action = active && chamber.time.leg.sequence?.action;
    const glide = 1 - Math.exp(-dt / 0.08);
    for (let i = 0; i < 4; i++) {
      shape[i] += glide * ((action ? action[i] : 0) - shape[i]);
      music[i] += glide * ((action ? action[i + 4] : 0) - music[i]);
    }
    if (!active || !dt) return;
    meter.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const v of samples) sum += v * v;
    const rms = Math.sqrt(sum / samples.length);
    const m = (chamber.time.leg.performanceSample ??= {
      inputs: zero().concat(zero()),
      low: 1,
      high: 0,
      total: 0,
      frames: 0,
      burden: 0,
    });
    m.low = Math.min(m.low, rms);
    m.high = Math.max(m.high, rms);
    m.total += rms;
    m.frames++;
    m.burden += Math.max(0, ...(chamber.acoustics.room?.network?.meter || []).map((v) => 1 - v[1]));
    for (let i = 0; i < 4; i++) {
      m.inputs[i] +=
        chamber.anticipation.drive[i] + 0.58 * shape[i] + 0.25 * chamber.foresight.paths[i].shape;
      m.inputs[i + 4] += (chamber.interplay.layers[i].gain - 1) * 2 + 0.33 * music[i];
    }
  }
  function finish(L) {
    chamber.horizon.finish(L, L.performanceSample);
  }
  function restore(data) {
    if (
      Array.isArray(data) &&
      data.length === 8 &&
      data.every((r) => r && Array.isArray(r.delta) && r.delta.length === 4)
    )
      stats = data;
  }
  return {
    step,
    finish,
    monitor,
    reset,
    restore,
    shape,
    music,
    save: () => stats,
  };
}

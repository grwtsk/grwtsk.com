import { edges, horizon } from '../audio/microphone.js';

// The finite signed-height operator has two coordinates per occurrence, ±γ.
// The real cosine channel stores their common amplitude once. Applying the
// same positive diagonal to each sign preserves conjugacy. Freeze the gains
// before applying them so inversion never needs to run the predictor again.
export function zeroFilter(modes) {
  const gains = Float64Array.from(modes, (mode) => mode.gain);
  if (gains.some((g) => !(g > 0) || !Number.isFinite(g) || !Number.isFinite(1 / g)))
    throw new RangeError('Zero gains must be positive and invertible');
  function transform(values, inverse) {
    if (values.length !== gains.length) throw new RangeError('Wrong number of zero coefficients');
    return Float64Array.from(values, (v, i) => inverse ? v / gains[i] : v * gains[i]);
  }
  return {
    apply: (values) => transform(values, false),
    invert: (values) => transform(values, true),
  };
}

// Broad support keeps a narrow sound between two sparse knots audible.
const combine = (local, broad) => 0.6 * local + 0.4 * broad;
const bandAt = hz => hz < edges[1] ? 0 : hz < edges[2] ? 1 : hz < edges[3] ? 2 : 3;
const frequencyPosition = hz => Math.min(1, Math.max(0, Math.log(hz / edges[0]) / Math.log(edges[4] / edges[0])));
const response = (prediction, memory, gain) => Math.tanh((1.6 * prediction + 0.6 * memory) * gain);

// Project only after equalizing the individual terms. Use the same phase
// power as Scan::chord_sample so a shared pitch need not mean a shared gain.
function project(modes, weights, cursor, pitches) {
  const dry = new Float64Array(pitches);
  const wet = new Float64Array(pitches);
  const u = Math.log(cursor);
  const bands = [0, 0, 0, 0];
  const points = [];
  let mass = 0, centroid = 0;
  for (const [i, mode] of modes.entries()) {
    const { height, pitch, gain, band, prediction, memory, measuredHz } = mode;
    const power = weights[i] ** 2 * (0.55 - 0.45 * Math.cos(height * u));
    dry[pitch] += power;
    wet[pitch] += power * gain ** 2;
    // Memory can change an existing prediction, never create support.
    if (!(power > 0 && measuredHz > 0 && prediction > 0 && mode.precision > 0)) continue;
    const strength = response(prediction, memory, gain);
    const frequency = frequencyPosition(measuredHz);
    points.push({ ...mode, frequency, strength, power: power * (gain * strength) ** 2 });
    bands[band] = Math.max(bands[band], strength);
    mass += strength ** 2;
    centroid += frequency * strength ** 2;
  }
  const pitchGains = dry.map((power, i) => power ? Math.sqrt(wet[i] / power) : 1);
  return { pitchGains, bands, points, brightness: mass ? centroid / mass : 0.5 };
}

export function createZeroEqualizer(chamber) {
  const history = new Map();
  let current = null;
  function clear() {
    history.clear();
    current = null;
  }
  // Both scheduler and display must check the projected prediction before
  // advancing. A new analyser observation has its own immutable room object.
  function ready() {
    const room = chamber.microphone.sample();
    if (!current || room !== current.observation) step(room);
    return current !== null;
  }
  function step(room = chamber.microphone.sample()) {
    const { time, synth, windowProfile: profile, microphone } = chamber;
    if (chamber.ink.svg) return;
    if (!time.armed || time.muted || !synth.playing) return clear();
    const samples = profile.frame?.samples;
    // The score already measures the aperture width in integer cells:
    // Δx = 2πx/H. Compare it to a one-cell interval on a bounded scale.
    const delta = chamber.ink.guide?.delta;
    if (!room || !microphone.hasSignal || !samples?.length || !(delta > 0 && Number.isFinite(delta))) {
      current = null;
      return;
    }
    const resolution = 1 / (1 + delta);
    const now = synth.audio.currentTime;
    const when = (microphone.observedAt ?? now) + horizon;
    const broad = microphone.forecast(when);
    if (!broad) return clear();
    const learned = time.leg?.forecast;
    // Cover the room's log-frequency range even in a small aperture.
    // Re-sampling can move a zero to a different slot, so only its global
    // one-based occurrence rank can identify its history.
    const first = samples[1];
    const span = samples.at(-3) - first;
    const positionAt = (height) => (span ? (height - first) / span : 0.5);
    const frequencies = Float64Array.from({ length: samples.length / 4 }, (_, i) =>
      edges[0] * (edges.at(-1) / edges[0]) ** positionAt(samples[4 * i + 1]),
    );
    const modes = [];
    let mean = 0;
    for (let k = 0; k < samples.length; k += 4) {
      const rank = samples[k], height = samples[k + 1];
      const hz = frequencies[k / 4];
      const left = frequencies[k / 4 - 1] ?? edges[0];
      const right = frequencies[k / 4 + 1] ?? edges[4];
      const local = microphone.atFrequency(hz, when, left, right);
      if (!local) return clear();
      const { measuredHz, accuracy } = local;
      const band = bandAt(measuredHz ?? hz);
      // A new frequency starts halfway along the available radius until
      // the first forecast can be compared with a later measurement.
      const precision = resolution * (accuracy ?? 0.5);
      const prediction = combine(local.prediction, broad[band]);
      const observed = combine(local.present, room.bands[band]);
      const old = history.get(rank);
      // Integrate only observed sound. Decay old entries across gaps without
      // treating a newly returned zero as if it had been audible throughout.
      const dt = old ? now - old.time : 0;
      const retain = Math.exp(-dt / 1.2);
      const memory = old
        ? old.mean * retain + observed * (1 - Math.exp(-Math.min(dt, 0.15) / 1.2))
        : local.memory;
      history.delete(rank);
      history.set(rank, { time: now, mean: memory });
      mean += prediction;
      modes.push({
        rank, height, hz, left, right, measuredHz, delta, resolution, accuracy, precision,
        pitch: samples[k + 3], band, prediction, memory,
      });
    }
    // Limited session-local history across aperture changes, including
    // gaps in which an occurrence is temporarily absent from the preview.
    if (history.size > 4096) {
      const oldest = history.keys();
      while (history.size > 4096) history.delete(oldest.next().value);
    }
    mean /= modes.length;
    for (const mode of modes) {
      const { prediction, memory, band } = mode;
      const prior = learned ? learned.trust * (learned.expected[7 + band] - 0.5) : 0;
      // A sustained spectrum keeps its relative shape. Prediction error
      // adds a transient accent that settles as the rank's memory catches up.
      const contrast = 3 * (prediction - mean) + 1.5 * (prediction - memory) + room.level * prior;
      mode.gain = 2 ** (1.6 * Math.tanh(contrast * (0.5 + mode.precision)));
    }
    const filter = zeroFilter(modes);
    const weights = filter.apply(profile.weights);
    const { pitchGains, bands, brightness, points } = project(
      modes, profile.weights, chamber.crests.cursor, synth.notes.length,
    );
    if (!points.length) {
      current = null;
      return;
    }
    current = {
      observation: room, modes, points, filter, weights, pitchGains,
      ambient: { bands, brightness, level: Math.max(...bands), onset: room.onset, texture: room.texture },
    };
  }
  // At scheduling time extrapolate to the actual onset. Use the last
  // complete diagonal without modifying it or learning from a prediction.
  function forecast(when) {
    if (!current) return null;
    const broad = chamber.microphone.forecast(when);
    if (!broad || !chamber.microphone.hasSignal) return null;
    const bands = [0, 0, 0, 0];
    for (const { hz, left, right, measuredHz, band, memory, gain } of current.points) {
      const local = chamber.microphone.atFrequency(hz, when, left, right);
      if (local?.measuredHz !== measuredHz || !(local.prediction > 0)) continue;
      const prediction = combine(local.prediction, broad[band]);
      bands[band] = Math.max(bands[band], response(prediction, memory, gain));
    }
    return bands.some(power => power > 0) ? bands : null;
  }
  return {
    ready,
    step,
    forecast,
    clear,
    invalidate() { current = null; },
    get frame() { return current; },
    get ambient() { return current?.ambient ?? null; },
    get weights() { return current?.weights ?? chamber.windowProfile.weights; },
    get pitchGains() { return current?.pitchGains ?? null; },
  };
}

import { dragCoefficient, referenceMass, referenceRate, referenceTime } from './dynamics.js';

// The model runs ten octaves below the audio signals. This conversion is
// independent of the sampling rate, the number of buds and their order.
const timeScale = 1024;
const turn = 2 * Math.PI;

// The linearized tether has stiffness proportional to d² and mass
// proportional to d³. The peak of its velocity response is sqrt(K/m).
export function angularFrequency(d) {
  return Math.sqrt(referenceRate / (referenceTime * d));
}

// Measure the piano bus after the compressor.
export function spectrumReader(context, analyser) {
  analyser.fftSize = context.sampleRate > 48000 ? 8192 : 4096;
  analyser.smoothingTimeConstant = 0;
  const bins = new Float32Array(analyser.frequencyBinCount);
  const power = new Float64Array(bins.length);
  const spectrum = { binHz: context.sampleRate / analyser.fftSize, power };
  let last = context.currentTime;
  return () => {
    analyser.getFloatFrequencyData(bins);
    const now = context.currentTime, dt = now - last;
    last = now;
    const attack = -Math.expm1(-dt / 0.06), release = -Math.expm1(-dt / 0.24);
    // DC cannot excite vibration. Keep every positive frequency supplied
    // by the analyser, smoothing the linear power in each bin independently.
    for (let i = 1; i < bins.length; i++) {
      const db = bins[i];
      const target = Number.isFinite(db) ? 10 ** (Math.min(0, db) / 10) : 0;
      power[i] += (target - power[i]) * (target > power[i] ? attack : release);
    }
    return spectrum;
  };
}

// For each measured angular frequency w, the normalized velocity power
// gain is w² / (w² + tau² (w² - omega²)²). Keep each positive bin separate.
export function spectrumResponse() {
  let squared = new Float64Array(0), weighted = squared, size = 0;

  function read({ binHz, power }) {
    if (!(binHz > 0 && Number.isFinite(binHz)) || !power?.length)
      throw new RangeError('Expected a power spectrum and positive bin spacing');
    if (squared.length < power.length) {
      squared = new Float64Array(power.length);
      weighted = new Float64Array(power.length);
    }
    size = 0;
    const step = turn * binHz / timeScale;
    for (let j = 1; j < power.length; j++) {
      const level = power[j];
      if (!Number.isFinite(level) || level < 0) throw new RangeError('Invalid bin power');
      if (!level) continue;
      const w2 = (j * step) ** 2;
      squared[size] = w2;
      weighted[size++] = level * w2;
    }
    return size > 0;
  }

  function response(omega, tau) {
    const peak = omega * omega;
    let power = 0;
    for (let j = 0; j < size; j++) {
      const detuning = tau * (squared[j] - peak);
      power += weighted[j] / (squared[j] + detuning * detuning);
    }
    return power;
  }
  return { read, response };
}

// Acoustic and predictive pressure act along the same undeformed tip.
export function terminalDirection({ nodes, limbs, roots }, i, out, j = 0) {
  const { position, parent } = nodes[i];
  const from = limbs[i - roots]?.control2 ?? nodes[parent].position;
  const x = position[0] - from[0], y = position[1] - from[1], z = position[2] - from[2];
  const length = Math.hypot(x, y, z) || 1;
  out[j] = x / length;
  out[j + 1] = y / length;
  out[j + 2] = z / length;
}

export function budResonance(trace, buds, viscosity) {
  const spectrum = spectrumResponse();
  const phase = new Float64Array(buds.length), omega = phase.slice(), amplitude = phase.slice();
  const direction = new Float64Array(3 * buds.length);
  const byDiameter = new Map();
  const relaxation = referenceMass / dragCoefficient(viscosity);
  for (let b = 0; b < buds.length; b++) terminalDirection(trace, buds[b], direction, 3 * b);

  function tune(sample, diameter, count) {
    phase.fill(0, count);
    if (!spectrum.read(sample) || !count) return false;
    // Share the exact sum only for identical volumes in this frame.
    byDiameter.clear();
    for (let b = 0; b < count; b++) {
      const d = diameter[b];
      omega[b] = angularFrequency(d);
      let level = byDiameter.get(d);
      if (level === undefined) {
        const rms = Math.sqrt(spectrum.response(omega[b], relaxation * d * d));
        // Smooth saturation at half response for -40 dB RMS.
        level = rms / (0.01 + rms);
        byDiameter.set(d, level);
      }
      // Divide the pressure force m0 d² level by drag to express it
      // as a velocity added to the fluid sample for this bud only.
      amplitude[b] = relaxation * d * level;
    }
    return true;
  }

  function excite(b, dt, u) {
    const sweep = dt * omega[b], end = phase[b] + sweep;
    // Integrate the oscillator over the actual coupling substep. Changing
    // volume during growth changes its frequency without resetting phase.
    const mean = (Math.sin(end) - Math.sin(phase[b])) / sweep;
    phase[b] = end % turn;
    for (let k = 0; k < 3; k++) u[k] += direction[3 * b + k] * amplitude[b] * mean;
  }
  return { tune, excite };
}

// The four frequency ranges follow the chamber's layer order: surface,
// modular walk, sieve and prime ring. No waveform enters the synthesizer.
export const edges = Object.freeze([70, 250, 750, 2200, 8000]);
const unit = (value) => Math.min(1, Math.max(0, value));
const compress = (db) => unit((db + 92) / 80);
const trend = (seconds) => 1 - Math.exp(-Math.max(0, seconds) / 0.18);
export const horizon = 0.12;
const cadence = 0.02;
const lookAhead = trend(horizon);

export function createBandPredictor(sampleRate, fftSize) {
  const hzPerBin = sampleRate / fftSize;
  const bins = edges.map((hz) => Math.min(fftSize / 2, Math.ceil(hz / hzPerBin)));
  // Include the nearest measured bin at the two outer limits.
  bins[0] = Math.max(1, Math.round(edges[0] / hzPerBin));
  bins[4] = Math.min(fftSize / 2, Math.round(edges[4] / hzPerBin) + 1);
  const frequency = Float32Array.from({ length: bins[4] }, (_, j) =>
    unit(Math.log((j * hzPerBin) / edges[0]) / Math.log(edges[4] / edges[0])),
  );
  const fast = new Float32Array(bins[4]);
  const slow = fast.slice();
  const memory = fast.slice();
  const live = new Uint8Array(bins[4]);
  const error = fast.slice();
  const scored = new Float64Array(bins[4]).fill(-Infinity);
  // Retain only normalized forecasts and presence flags. The ring spans
  // the 120 ms horizon plus one slot beyond each end at 20 ms cadence.
  const pending = Array.from({ length: Math.ceil(horizon / cadence) + 2 }, () => ({
    due: Infinity, forecast: fast.slice(), live: live.slice(),
  }));
  let write = 0, issued = -Infinity, hasSignal = false;
  const bands = [0, 0, 0, 0];
  const baseline = bands.slice();
  let last, ambient = null;

  function observe(spectrum, now) {
    const dt = last === undefined ? 0.025 : now - last;
    if (!Number.isFinite(now) || dt <= 0) return;
    // Interpolate only between observations bracketing the due time.
    // A stalled audio clock or a long frame gap breaks the comparison.
    if (dt > 0.16) {
      for (const frame of pending) frame.due = Infinity;
      scored.fill(-Infinity);
    }
    const due = pending.filter(frame => frame.due <= now + 1e-9).sort((a, b) => a.due - b.due);
    for (const frame of due) frame.fraction = unit(1 - (now - frame.due) / dt);
    last = now;
    const attack = 1 - Math.exp(-dt / 0.06);
    const release = 1 - Math.exp(-dt / 0.24);
    const retain = 1 - Math.exp(-dt);
    let total = 0, centroid = 0, logPower = 0, rise = 0;
    function smooth(short, long, i, level) {
      // Do not extrapolate a rise through an abrupt cutoff.
      if (!level) long[i] = Math.max(long[i], short[i]);
      short[i] += attack * (level - short[i]);
      long[i] += release * (level - long[i]);
    }
    for (let i = 0; i < bands.length; i++) {
      let power = 0;
      for (let j = bins[i]; j < bins[i + 1]; j++) {
        const db = Number.isFinite(spectrum[j]) ? Math.min(0, spectrum[j]) : -Infinity;
        const level = compress(db);
        const previous = fast[j];
        smooth(fast, slow, j, level);
        live[j] = level > 0;
        // Score in fixed FFT coordinates before projecting to any aperture.
        // Two empty endpoints cannot improve a bin's apparent accuracy.
        for (const frame of due) {
          if (!frame.live[j] && !live[j]) continue;
          const actual = previous + frame.fraction * (fast[j] - previous);
          const miss = Math.abs(frame.forecast[j] - actual);
          const elapsed = frame.due - scored[j];
          const weight = elapsed > 1 ? 1 : 1 - Math.exp(-elapsed / 0.5);
          error[j] += weight * (miss - error[j]);
          scored[j] = frame.due;
        }
        memory[j] += retain * (level - memory[j]);
        if (!level) continue;
        // Combine powers before compressing each band. The centroid is on
        // a log-frequency axis. Normalized spectral entropy measures texture.
        const p = 10 ** (db / 10);
        power += p;
        centroid += p * frequency[j];
        logPower += p * Math.log(p);
      }
      total += power;
      smooth(bands, baseline, i, compress(10 * Math.log10(power)));
      rise = Math.max(rise, bands[i] - baseline[i]);
    }
    for (const frame of due) frame.due = Infinity;
    hasSignal = total > 0;
    if (hasSignal && now - issued >= cadence - 1e-9) {
      const frame = pending[write];
      write = (write + 1) % pending.length;
      issued = now;
      frame.due = now + horizon;
      frame.live.set(live);
      for (let j = bins[0]; j < bins[4]; j++)
        frame.forecast[j] = unit(fast[j] + lookAhead * (fast[j] - slow[j]));
    }
    const level = (ambient?.level ?? 0) * (1 - attack) + attack * compress(10 * Math.log10(total));
    if (!total && level < 0.001) {
      ambient = null;
      return;
    }
    const glide = (prior, value) => unit(prior + attack * (value - prior));
    const brightness = total ? centroid / total : ambient.brightness;
    const texture = total ? (Math.log(total) - logPower / total) / Math.log(bins[4] - bins[0]) : ambient.texture;
    ambient = Object.freeze({
      level,
      bands: Object.freeze(bands.slice()),
      onset: glide(ambient?.onset ?? 0, unit(3 * rise)),
      brightness: glide(ambient?.brightness ?? brightness, brightness),
      texture: glide(ambient?.texture ?? texture, texture),
    });
  }

  function predict(when = last) {
    if (!ambient) return null;
    const ahead = trend(when - last);
    return bands.map((level, i) => unit(level + ahead * (level - baseline[i])));
  }

  // Query one frame repeatedly without rereading the analyser between ranks.
  function atFrequency(hz, when = last, left = hz, right = hz) {
    if (!ambient || !Number.isFinite(hz)) return null;
    const center = Math.max(edges[0], Math.min(edges[4], hz));
    const bin = Math.max(bins[0], Math.min(bins[4] - 1, center / hzPerBin));
    const i = Math.floor(bin), j = Math.min(i + 1, bins[4] - 1);
    const interpolate = (v) => v[i] + (bin - i) * (v[j] - v[i]);
    const ahead = trend(when - last);
    const present = interpolate(fast);
    const contributionAt = k => live[k] ? unit(fast[k] + ahead * (fast[k] - slow[k])) : 0;
    const lower = (1 - (bin - i)) * contributionAt(i);
    const upper = (bin - i) * contributionAt(j);
    const result = {
      present,
      prediction: lower + upper,
      memory: interpolate(memory),
      measuredHz: null,
      accuracy: null,
    };
    // A knot can span many bins or lie between two bins. Attribute the
    // strongest live contribution to its actual frequency, never to a tail
    // from a previous sound or to the nominal frequency of the knot.
    let strongest = 0;
    function support(k, contribution) {
      if (!live[k] || !(contribution > strongest)) return;
      strongest = contribution;
      result.measuredHz = k * hzPerBin;
      result.accuracy = last - scored[k] <= 1 ? 1 - error[k] : null;
    }
    support(i, lower);
    support(j, upper);
    // Sparse apertures can leave hundreds of bins between two zeros.
    // Each bin supports the two adjacent knots with complementary weights
    // in log Hz. Keep the strongest contribution so wide intervals do not
    // bury a narrow tone. Interpolation above covers sub-bin knot spacing.
    if (left === right) return result;
    const lo = Math.max(bins[0], Math.ceil(left / hzPerBin));
    const hi = Math.min(bins[4] - 1, Math.floor(right / hzPerBin));
    const below = Math.log(center / left), above = Math.log(right / center);
    for (let k = lo; k <= hi; k++) {
      const delta = Math.log((k * hzPerBin) / center);
      const weight = delta === 0 ? 1 : unit(1 - Math.abs(delta) / (delta < 0 ? below : above));
      result.present = Math.max(result.present, weight * fast[k]);
      const contribution = weight * contributionAt(k);
      result.prediction = Math.max(result.prediction, contribution);
      support(k, contribution);
      result.memory = Math.max(result.memory, weight * memory[k]);
    }
    return result;
  }
  return {
    observe, predict, atFrequency,
    get ambient() { return ambient; },
    get hasSignal() { return hasSignal; },
  };
}

export function createMicrophone(chamber) {
  let current;
  const release = (stream) => stream.getTracks().forEach((track) => track.stop());
  const warnFiltered = () => console.warn('Microphone disabled. Cannot confirm echo cancellation is off.');

  function stop() {
    const session = current;
    current = undefined;
    chamber.synth.allowOutput?.(false);
    chamber.equalizer?.clear();
    if (!session) return;
    session.track?.removeEventListener('ended', session.onEnded);
    if (session.stream) release(session.stream);
    session.source?.disconnect();
    session.analyser?.disconnect();
  }
  chamber.lifetime.addEventListener('abort', stop, { once: true });

  async function start() {
    // Listening requires a visible top-level page and a recent user gesture.
    if (typeof window !== 'undefined' &&
        (!window.isSecureContext || window.top !== window || document.hidden ||
          navigator.userActivation?.isActive === false)) return;
    const audio = chamber.synth.audio;
    if (!audio || current || chamber.lifetime.aborted || !chamber.time.armed || chamber.time.muted) return;
    const devices = globalThis.navigator?.mediaDevices;
    if (!devices?.getUserMedia) return;
    const session = {};
    current = session;
    try {
      const stream = await devices.getUserMedia({
        video: false,
        audio: {
          channelCount: 1,
          echoCancellation: { exact: false },
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      // A permission prompt may outlive pause, disposal or a subsequent Play.
      if (current !== session) return release(stream);
      session.stream = stream;
      const tracks = stream.getTracks();
      const [track] = tracks;
      if (!chamber.time.armed || chamber.time.muted || tracks.length !== 1 ||
          track.kind !== 'audio' || track.readyState !== 'live') return stop();
      // Unsupported constraints may be ignored. Never attach an unverified
      // input or retry with a weaker request.
      if (track.getSettings?.()?.echoCancellation !== false) {
        stop();
        warnFiltered();
        return;
      }
      session.track = track;
      session.onEnded = () => {
        if (current === session) stop();
      };
      track.addEventListener('ended', session.onEnded, { once: true });
      session.source = audio.createMediaStreamSource(stream);
      const analyser = audio.createAnalyser();
      session.analyser = analyser;
      analyser.fftSize = audio.sampleRate > 48000 ? 8192 : 4096;
      analyser.smoothingTimeConstant = 0;
      session.spectrum = new Float32Array(analyser.frequencyBinCount);
      session.predictor = createBandPredictor(audio.sampleRate, analyser.fftSize);
      // The analyser is a terminal node. Never monitor the mic through speakers.
      session.source.connect(analyser);
    } catch (error) {
      // Keep the output gate closed if permission, hardware or node setup fails.
      if (current === session) {
        stop();
        if (error?.name === 'OverconstrainedError') warnFiltered();
      }
    }
  }

  function active() {
    const session = current;
    if (!session?.analyser || chamber.time.muted || !chamber.time.armed) return null;
    if (session.track.readyState === 'ended') {
      stop();
      return null;
    }
    return session.track.muted || !session.track.enabled ? null : session;
  }

  function sample() {
    const session = active();
    if (!session) return null;
    const now = chamber.synth.audio.currentTime;
    if (session.last === undefined || now - session.last >= cadence - 1e-9) {
      session.last = now;
      try {
        session.analyser.getFloatFrequencyData(session.spectrum);
        session.predictor.observe(session.spectrum, now);
      } catch {
        stop();
        return null;
      } finally {
        session.spectrum.fill(-Infinity);
      }
    }
    return session.predictor.ambient;
  }

  return {
    start,
    stop,
    sample,
    get observedAt() {
      return active()?.last;
    },
    forecast(when) {
      return active()?.predictor.predict(when) ?? null;
    },
    atFrequency(hz, when, left, right) {
      return active()?.predictor.atFrequency(hz, when, left, right) ?? null;
    },
    get ambient() {
      return active()?.predictor.ambient ?? null;
    },
    get hasSignal() {
      return active()?.predictor.hasSignal ?? false;
    },
  };
}

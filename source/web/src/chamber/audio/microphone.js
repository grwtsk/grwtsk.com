// The four frequency ranges follow the chamber's layer order: surface,
// modular walk, sieve and prime ring. No waveform enters the synthesizer.
const edges = [70, 250, 750, 2200, 8000];

export function createBandPredictor(sampleRate, fftSize) {
  const bins = edges.map((hz) => Math.min(fftSize / 2, Math.ceil((hz * fftSize) / sampleRate)));
  const fast = [0, 0, 0, 0];
  const slow = fast.slice();
  let last;

  function observe(spectrum, now) {
    const dt = last === undefined ? 0.025 : now - last;
    if (dt <= 0) return;
    last = now;
    const attack = 1 - Math.exp(-dt / 0.06);
    const baseline = 1 - Math.exp(-dt / 0.24);
    for (let i = 0; i < fast.length; i++) {
      // Web Audio returns dB magnitudes. Add powers before compressing.
      let power = 0;
      for (let j = bins[i]; j < bins[i + 1]; j++) {
        const db = spectrum[j];
        if (Number.isFinite(db)) power += 10 ** (Math.min(0, db) / 10);
      }
      const level = Math.tanh(32 * Math.max(0, Math.sqrt(power) - 0.001));
      // A short attack can leave the fast filter above the baseline even
      // after a cutoff. Do not predict another rise into silence.
      if (level === 0) slow[i] = Math.max(slow[i], fast[i]);
      fast[i] += attack * (level - fast[i]);
      slow[i] += baseline * (level - slow[i]);
    }
  }

  function predict(when) {
    if (last === undefined) return null;
    // Estimate the slope from filters 180 ms apart. Dampen the extrapolation
    // so a transient can't keep growing through a long look-ahead queue.
    const trend = 1 - Math.exp(-Math.max(0, when - last) / 0.18);
    const result = fast.map((level, i) => Math.min(1, Math.max(0, level + trend * (level - slow[i]))));
    return Math.max(...result) < 0.015 ? null : result;
  }
  return { observe, predict };
}

export function createMicrophone(chamber) {
  let current;
  const release = (stream) => stream.getTracks().forEach((track) => track.stop());

  function stop() {
    const session = current;
    current = undefined;
    if (!session) return;
    session.track?.removeEventListener('ended', session.onEnded);
    if (session.stream) release(session.stream);
    session.source?.disconnect();
    session.analyser?.disconnect();
  }
  chamber.lifetime.addEventListener('abort', stop, { once: true });

  async function start() {
    const audio = chamber.synth.audio;
    if (!audio || current || chamber.lifetime.aborted || !chamber.time.running || chamber.time.muted) return;
    const devices = globalThis.navigator?.mediaDevices;
    if (!devices?.getUserMedia) return;
    const session = {};
    current = session;
    try {
      const stream = await devices.getUserMedia({
        video: false,
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: false },
      });
      // A permission prompt may outlive pause, disposal or a subsequent Play.
      if (current !== session) return release(stream);
      session.stream = stream;
      const [track] = stream.getAudioTracks();
      if (!track || track.readyState === 'ended') return stop();
      session.track = track;
      session.onEnded = () => {
        if (current === session) stop();
      };
      track.addEventListener('ended', session.onEnded, { once: true });
      session.source = audio.createMediaStreamSource(stream);
      const analyser = audio.createAnalyser();
      session.analyser = analyser;
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0;
      session.spectrum = new Float32Array(analyser.frequencyBinCount);
      session.predictor = createBandPredictor(audio.sampleRate, analyser.fftSize);
      // The analyser is a terminal node. Never monitor the mic through speakers.
      session.source.connect(analyser);
    } catch {
      // Playback continues if permission, hardware or node setup fails.
      if (current === session) stop();
    }
  }

  function forecast(when) {
    const session = current;
    if (!session?.analyser || session.track.muted || !session.track.enabled) return null;
    if (session.track.readyState === 'ended') {
      stop();
      return null;
    }
    const now = chamber.synth.audio.currentTime;
    if (session.last === undefined || now - session.last >= 0.02) {
      session.last = now;
      try {
        session.analyser.getFloatFrequencyData(session.spectrum);
      } catch {
        stop();
        return null;
      }
      session.predictor.observe(session.spectrum, now);
    }
    return session.predictor.predict(when);
  }

  return { start, stop, forecast };
}

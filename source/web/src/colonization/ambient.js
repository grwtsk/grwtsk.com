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

function release(stream) {
  for (const track of stream.getTracks()) track.stop();
}

export function ambientInput(signal, onChange) {
  let current;
  signal.addEventListener('abort', stop, { once: true });

  function stop() {
    if (!current) return;
    const session = current;
    current = undefined;
    session.events.abort();
    if (session.stream) release(session.stream);
    session.source?.disconnect();
    session.context?.close().catch(() => {});
    onChange(false);
  }

  async function capture(session) {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: false,
      audio: {
        channelCount: 1, echoCancellation: { exact: false },
        noiseSuppression: false, autoGainControl: false,
      },
    });
    // A permission prompt can outlive both the view and a subsequent request.
    if (current !== session) return release(stream);
    session.stream = stream;
    const [track] = stream.getAudioTracks();
    if (track?.readyState !== 'live' || track.getSettings().echoCancellation !== false)
      return stop();
    track.addEventListener('ended', stop, { signal: session.events.signal });
  }

  async function toggle() {
    if (signal.aborted) return;
    if (current) return stop();
    const session = current = { events: new AbortController() };
    try {
      // Start both requests within the user gesture. The graph ends at the
      // analyser, with no connection to an output device.
      const context = session.context = new AudioContext();
      context.addEventListener('statechange', () => {
        if (context.state === 'closed' || (session.read && context.state !== 'running')) stop();
      }, { signal: session.events.signal });
      await Promise.all([context.resume(), capture(session)]);
      if (current !== session) return;
      if (context.state !== 'running') return stop();
      const analyser = context.createAnalyser();
      session.source = context.createMediaStreamSource(session.stream);
      session.source.connect(analyser);
      session.read = spectrumReader(context, analyser);
    } catch {
      if (current === session) stop();
      return;
    }
    onChange(true);
  }

  function sample() {
    try { return current?.read?.(); }
    catch { stop(); }
  }

  return { toggle, stop, sample };
}

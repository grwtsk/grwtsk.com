function envelopes(context, analyser) {
  analyser.fftSize = context.sampleRate > 48000 ? 8192 : 4096;
  analyser.smoothingTimeConstant = 0;
  const bins = new Float32Array(analyser.frequencyBinCount);
  // A bin belongs to [low, high) according to its center frequency.
  const edges = [70, 250, 2200, 8000].map(hz =>
    Math.min(bins.length, Math.ceil(hz * analyser.fftSize / context.sampleRate)));
  const levels = [0, 0, 0];
  let last = context.currentTime;
  return () => {
    analyser.getFloatFrequencyData(bins);
    const now = context.currentTime, dt = now - last;
    last = now;
    for (let band = 0; band < levels.length; band++) {
      // Add linear powers before compressing the band from -92 to -12 dB.
      let power = 0;
      for (let i = edges[band]; i < edges[band + 1]; i++)
        if (Number.isFinite(bins[i])) power += 10 ** (bins[i] / 10);
      const target = Math.min(1, Math.max(0, (10 * Math.log10(power) + 92) / 80));
      const tau = target > levels[band] ? 0.06 : 0.24;
      levels[band] += (target - levels[band]) * -Math.expm1(-dt / tau);
    }
    return levels;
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
      session.read = envelopes(context, analyser);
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

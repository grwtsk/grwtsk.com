import { Vector3 } from 'three';
import { primePitch } from '../chamber/voices.js';
import { lightSpeed } from './dynamics.js';
import { focusAmount } from './focus.js';
import { spectrumReader } from './resonance.js';

// Keep the 88 distinct phase channels, spaced evenly in log frequency
// across three octaves from A0 to A3. Folding octaves would merge phases.
const frequencies = Float64Array.from({ length: 88 }, (_, rank) => 27.5 * 2 ** (3 * rank / 87));

// For each key, add the zero phasors before taking a magnitude. Normalize
// by the original vote mass so destructive interference stays audible as
// a reduction in level, including within one bud.
export function budVoices(votes, zeroSpectrum) {
  const keys = new Map();
  let total = 0;
  function add(rank, mass, real, imag) {
    if (!(mass > 0) || !Number.isFinite(mass)) return;
    let key = keys.get(rank);
    if (!key) {
      key = { rank, frequency: frequencies[rank], contribution: 0, sine: 0, cosine: 0 };
      keys.set(rank, key);
    }
    key.contribution += mass;
    key.sine += real;
    key.cosine += imag;
    total += mass;
  }
  for (const { label, weight = 1 } of votes) {
    if (!Number.isSafeInteger(label) || label < 2 || !(weight > 0)) continue;
    if (!zeroSpectrum) {
      add(primePitch(label).rank, weight, weight, 0);
      continue;
    }
    const row = zeroSpectrum.get(label);
    if (!row) continue;
    for (let rank = 0; rank < row.mass.length; rank++)
      add(rank, weight * row.mass[rank], weight * row.real[rank], weight * row.imag[rank]);
  }
  for (const key of keys.values()) {
    key.sine *= 0.8 / total;
    key.cosine *= 0.8 / total;
    key.level = Math.hypot(key.sine, key.cosine);
  }
  return Array.from(keys.values());
}

// For one prime the sum of the vote weights multiplies both phasors
// and mass, and cancels in budVoices. Mixed primes need their own sum.
function singleLabel(votes) {
  const label = votes[0]?.label;
  if (Number.isSafeInteger(label) && label >= 2 && votes.every(({ label: key, weight = 1 }) =>
    key === label && weight > 0 && Number.isFinite(weight))) return label;
}

// sin(ωt + γ) = cos(γ) sin(ωt) + sin(γ) cos(ωt). The two carriers
// share a clock across buds. A late arrival taps the running pair.
function* components(notes, keepPair = false) {
  for (const { rank, frequency, sine, cosine } of notes) {
    yield { carrier: 2 * rank, frequency, level: sine };
    if (keepPair || cosine !== 0) yield { carrier: 2 * rank + 1, frequency, level: cosine };
  }
}

// Sonify the excess travel time along the same straight ray as the lens.
// Measure relative to a flat path so ordinary camera distance adds no
// latency. Integrate only to the boundary, without periodic repetitions.
function excessTime(metric, { x, y, z }, eye, speed) {
  const radius = metric.width / 2, h = metric.spacing;
  const dx = eye.x - x, dy = eye.y - y, dz = eye.z - z;
  const d = Math.hypot(dx, dy, dz);
  if (!d) return 0;
  const nx = dx / d, ny = dy / d, nz = dz / d;
  const exit = (p, n) => n > 0 ? (radius - p) / n : n < 0 ? (-radius - p) / n : Infinity;
  const limit = Math.min(d, exit(x, nx), exit(y, ny), exit(z, nz));
  let extra = 0;
  for (let s = 0; s < limit; s += h) {
    const width = Math.min(h, limit - s), mid = s + width / 2;
    extra += width * (1 / metric.rate(x + mid * nx, y + mid * ny, z + mid * nz) - 1);
  }
  return extra / speed;
}

export function budPiano(doc, signal, invalidate, { onInput, onStop, zeroSpectrum } = {}) {
  const active = new Map(), chords = new Set();
  const point = new Vector3();
  let session, listener, locate, metric, focus, playback;

  // The listener faces down camera -Z. Fit the visible frustum to
  // the sound stage, preserving depth even for a bud moving offscreen.
  function position(chord, context, initial) {
    const panner = chord.panner;
    if (!locate || !locate(chord.node, point)) return;
    const now = context.currentTime, quantum = 128 / context.sampleRate;
    function move(param, value) {
      if (initial) param.setValueAtTime(value, now);
      else param.setTargetAtTime(value, now, quantum);
    }
    if (chord.delay) {
      // A common render quantum leaves room for negative excess
      // without advancing an audio sample.
      const extra = metric ? excessTime(metric, point, listener.position, playback?.c ?? lightSpeed) : 0;
      const delay = Math.min(1, Math.max(0, quantum + extra));
      if (initial) chord.latency = delay;
      move(chord.delay.delayTime, delay);
    }
    if (chord.pressure) {
      // Evaluate the same physical tip as the blur mask, before projection.
      // Use the actual blur fraction so even the outer rim retains sound.
      const lapse = metric?.lapse(point.x, point.y, point.z) ?? 1;
      const memory = playback?.recall.at(chord.node) ?? 0;
      const blur = focus ? focusAmount(point.length(), focus, memory) : 0;
      const pulse = playback?.forecast;
      const power = pulse?.node === chord.node ? 1 + memory * pulse.strength : 1;
      move(chord.pressure.gain, Math.sqrt(Math.max(0, power)) * lapse * (1 - Math.log2(1 + blur)));
    }
    if (!panner) return;
    point.applyMatrix4(listener.matrixWorldInverse).divideScalar(listener.position.length());
    const projection = listener.projectionMatrix.elements;
    point.x *= projection[0];
    point.y *= projection[5];
    move(panner.positionX, point.x);
    move(panner.positionY, point.y);
    move(panner.positionZ, point.z);
  }

  function spatialize(camera, readPosition, field, bounds, declaration) {
    playback = declaration;
    listener = camera;
    locate = readPosition;
    focus = bounds;
    metric = field?.lapse && field.rate ? field : undefined;
    for (const chord of chords) position(chord, session.context, false);
  }

  function disconnect(chord) {
    chord.release?.();
    chord.delay?.disconnect();
    chord.pressure?.disconnect();
    chord.envelope.disconnect();
    chord.panner?.disconnect();
  }

  function stop() {
    onStop?.();
    if (!session) return;
    for (const chord of chords) disconnect(chord);
    session.context.close().catch(() => {});
    session = undefined;
    chords.clear();
    active.clear();
    invalidate();
  }
  signal.addEventListener('abort', stop, { once: true });
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) stop(); }, { signal });
  doc.defaultView.addEventListener('pagehide', stop, { signal });

  function open() {
    return { context: new AudioContext({ latencyHint: 'interactive' }),
      held: new Map(), waiting: new Set(), tones: new Map(), buses: new Map() };
  }

  function connect(player) {
    const { context } = player;
    const output = player.output = context.createDynamicsCompressor();
    output.threshold.value = -8;
    output.knee.value = 6;
    const analyser = player.analyser = context.createAnalyser();
    output.connect(analyser);
    analyser.connect(context.destination);
  }

  function finish(chord) {
    if (!chords.delete(chord)) return;
    disconnect(chord);
    if (active.has(chord.node) && ![...chords].some(other => other.node === chord.node))
      active.delete(chord.node);
    if (!chords.size) {
      session.read = undefined;
      if (!session.armed) session.context.suspend().catch(() => {});
    }
    invalidate();
  }

  // Every bud retains its own acoustic path, envelope and 3D position.
  function voice(player, node, notes) {
    const { context } = player;
    if (!player.output) connect(player);
    player.read ??= spectrumReader(context, player.analyser);
    const envelope = context.createGain();
    const chord = { node, notes, envelope, latency: 0 };
    if (metric || focus) {
      chord.pressure = context.createGain();
      chord.pressure.connect(envelope);
      // All partials on this bud follow one acoustic path. Fading
      // pressure never touches the shared oscillators or contact gate.
      if (metric && context.createDelay) {
        chord.delay = context.createDelay();
        chord.delay.connect(chord.pressure);
      }
    }
    if (listener && context.createPanner) {
      const panner = chord.panner = context.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.connect(player.output);
    }
    position(chord, context, true);
    chord.input = chord.delay ?? chord.pressure ?? chord.envelope;
    envelope.connect(chord.panner ?? player.output);
    chords.add(chord);
    active.set(node, 1);
    return chord;
  }

  function oscillator(player, frequency, carrier) {
    const { context } = player;
    const source = context.createOscillator();
    if (carrier % 2) {
      // One real fundamental with no DC, higher harmonics or rescaling.
      player.cosine ??= context.createPeriodicWave(
        new Float32Array([0, 1]), new Float32Array(2), { disableNormalization: true });
      source.setPeriodicWave(player.cosine);
    } else source.type = 'sine';
    source.frequency.value = frequency;
    return source;
  }

  function component(context, source, destination, level) {
    const mix = context.createGain();
    mix.gain.value = level;
    source.connect(mix);
    mix.connect(destination);
    return mix;
  }

  function partials(player, notes, destination) {
    const { context, tones } = player;
    // Even when the first bud is purely real, an incoming imaginary
    // component must join the cosine already aligned with that sine.
    return Array.from(components(notes, !!zeroSpectrum), ({ carrier, frequency, level }) => {
      let tone = tones.get(carrier);
      if (!tone) {
        tone = { source: oscillator(player, frequency, carrier), users: 0 };
        tones.set(carrier, tone);
      }
      tone.users++;
      return { carrier, tone, gain: component(context, tone.source, destination, level) };
    });
  }

  // Sum identical signed partials once, upstream of each bud's delay.
  // Keep the bus alive through the last release, including any re-entry.
  function hold(player, node, votes) {
    const { context, tones, buses } = player;
    const label = zeroSpectrum ? singleLabel(votes) : undefined;
    let mix = buses.get(label);
    const notes = mix?.notes ?? budVoices(votes, zeroSpectrum);
    if (!notes.length) return;
    const chord = voice(player, node, notes);
    // Screen distance and the focus sphere control loudness. HRTF
    // supplies direction without an extra camera-distance falloff.
    if (chord.panner) chord.panner.rolloffFactor = 0;
    const gate = chord.gate = context.createConstantSource();
    gate.offset.value = chord.envelope.gain.value = 0;
    gate.connect(chord.envelope.gain);
    if (!mix) {
      const bus = label === undefined ? undefined : context.createGain();
      mix = { notes, bus, users: 0, routes: partials(player, notes, bus ?? chord.input) };
      if (bus) buses.set(label, mix);
    }
    mix.users++;
    mix.bus?.connect(chord.input);
    chord.release = () => {
      gate.disconnect();
      mix.bus?.disconnect(chord.input);
      if (--mix.users) return;
      if (mix.bus) buses.delete(label);
      for (const { carrier, tone, gain } of mix.routes) {
        tone.source.disconnect(gain);
        gain.disconnect();
        if (!--tone.users) {
          if (tone.started) tone.source.stop();
          tones.delete(carrier);
        }
      }
    };
    gate.onended = () => {
      if (player === session) finish(chord);
    };
    player.held.set(node, chord);
    return chord;
  }

  // Interpolate the current level if a motion update arrives mid-ramp.
  function ramp(chord, to, at) {
    const offset = chord.gate.offset;
    const prev = chord.ramp;
    let from = 0;
    if (prev) {
      const t = Math.max(0, Math.min(1, (at - prev.at) / (prev.end - prev.at)));
      from = prev.from + t * (prev.to - prev.from);
      offset.cancelScheduledValues(at);
    }
    // Keep the gate closed until the delay line has its first sample.
    // An early exit still cancels the pending attack immediately.
    const start = to ? Math.max(at, chord.ready) : at;
    const end = start + 0.012;
    chord.ramp = { at: start, end, from, to };
    offset.setValueAtTime(from, start);
    offset.linearRampToValueAtTime(to, end);
    return end;
  }

  // Preserve the radial dynamics of a solo bud. Limit the sum of squared
  // gains for dense contacts without boosting quiet edges or a phase null.
  function balance({ held, levels }, at) {
    let power = 0;
    for (const chord of held.values()) {
      chord.level = levels?.get(chord.node) ?? 1;
      power += chord.level ** 2;
    }
    const divisor = Math.max(1, Math.sqrt(power));
    for (const chord of held.values()) {
      const target = chord.level / divisor;
      if (chord.ramp?.to !== target) ramp(chord, target, at);
    }
  }

  // Standalone gestures and predictor replies have their own finite clocks.
  function strike(player, node, notes, duration, reply = false) {
    const { context } = player;
    const chord = voice(player, node, notes);
    const sources = Array.from(components(notes), ({ carrier, frequency, level }) => {
      const source = oscillator(player, frequency, carrier);
      const mix = component(context, source, chord.input, level * (reply ? 0.6 : 1));
      source.onended = () => {
        source.disconnect();
        mix.disconnect();
        if (!--remaining) finish(chord);
      };
      return source;
    });
    let remaining = sources.length;
    const when = context.currentTime + 0.01, end = chord.end = when + duration;
    const gain = chord.envelope.gain;
    gain.setValueAtTime(0, when + chord.latency);
    gain.linearRampToValueAtTime(1, when + chord.latency + Math.min(0.012, duration / 3));
    gain.setValueAtTime(1, end - Math.min(0.14, duration / 3));
    gain.linearRampToValueAtTime(0, end);
    for (const source of sources) {
      source.start(when);
      source.stop(end);
    }
    invalidate();
  }

  function answer({ node, label, interval, due }) {
    const player = session;
    if (!due || !player?.armed || doc.hidden || player.context.state !== 'running') return false;
    const notes = budVoices([{ label }], zeroSpectrum);
    if (!notes.length) return false;
    strike(player, node, notes, Math.min(4, 2 * interval), true);
    return true;
  }

  // Stop the audio clock without discarding oscillators or their phases.
  function suspend() {
    if (!session) return;
    session.pending = undefined;
    session.waiting.clear();
    session.suspending = true;
    session.context.suspend().catch(() => {});
  }

  // A trusted gesture can enable Web Audio, but never selects a bud.
  // Cancel any deferred onset before resuming so unlocking stays silent.
  function unlock() {
    if (signal.aborted || doc.hidden) return;
    try {
      const player = session ??= open();
      player.pending = undefined;
      player.waiting.clear();
      // A quick tap can end before the queued suspension takes effect.
      if (player.suspending || player.context.state !== 'running') player.context.resume().catch(() => {});
      player.suspending = false;
    } catch { /* The drawing works without Web Audio. */ }
  }

  // One pending resume for the whole drawing. While it waits, remove
  // departing buds from the queue so they can never sound after leaving.
  async function input(node, votes, changes) {
    if (signal.aborted || doc.hidden || (!session && changes && !changes.entered.length)) return;
    let player;
    try {
      player = session ??= open();
      const { context, waiting, held } = player;
      const now = performance.now();
      if (changes) {
        // Keep the latest positions even while a browser resume is pending.
        player.levels = changes.levels;
        if (!changes.entered.length && !changes.exited.length) {
          balance(player, context.currentTime);
          return;
        }
        for (const id of changes.exited) {
          waiting.delete(id);
          const chord = held.get(id);
          if (!chord) continue;
          held.delete(id);
          active.delete(id);
          chord.gate.stop(ramp(chord, 0, context.currentTime));
          invalidate();
        }
        for (const id of changes.entered) if (!held.has(id)) waiting.add(id);
        if (!waiting.size && !held.size) return;
      }
      if (player.pending) return;
      if (context.state !== 'running') {
        const wake = player.pending = context.resume();
        try {
          await wake;
          if (session !== player || player.pending !== wake) return;
          if (context.state !== 'running' || performance.now() - now > 150) {
            waiting.clear();
            return;
          }
        } finally {
          if (player.pending === wake) player.pending = undefined;
        }
      }
      if (!changes) {
        const notes = budVoices(votes, zeroSpectrum);
        if (notes.length) {
          player.armed = onInput?.(node, now / 1000);
          strike(player, node, notes, 4);
        }
        return;
      }
      const fresh = [];
      for (const id of waiting) {
        const chord = hold(player, id, votes[id]);
        if (chord) fresh.push(chord);
      }
      waiting.clear();
      const at = context.currentTime;
      for (const tone of player.tones.values()) {
        if (tone.started) continue;
        tone.source.start(at);
        tone.started = true;
      }
      for (const chord of fresh) chord.ready = at + chord.latency;
      balance(player, at);
      for (const chord of fresh) chord.gate.start(at);
      if (fresh.length) invalidate();
    } catch {
      // Close a partially wired graph if the device becomes unavailable.
      if (player && session === player) stop();
    }
  }

  function play(node, votes) {
    return input(node, votes);
  }

  function updateContacts(changes, votes) {
    return input(undefined, votes, changes);
  }

  function sample(reduced) {
    if (!chords.size) return;
    const now = session.context.currentTime;
    active.clear();
    for (const { node, end, gate } of chords) {
      if (gate) {
        if (session.held.has(node)) active.set(node, 1);
        continue;
      }
      const level = reduced ? 1 : Math.min(1, (end - now) / 0.35);
      active.set(node, Math.max(active.get(node) ?? 0, level));
    }
    if (!reduced) return session.read();
  }
  return { unlock, suspend, play, updateContacts, answer, spatialize, sample, stop, active };
}

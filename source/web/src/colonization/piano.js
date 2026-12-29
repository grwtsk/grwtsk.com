import { Vector3 } from 'three';
import { hertz, primePitch } from '../chamber/voices.js';
import { spectrumReader } from './resonance.js';

// Sum the zero weights within one bud. The sign of each component
// relative to other buds is assigned once, when the contact starts.
export function budVoices(votes, zeroSpectrum) {
  const keys = new Map();
  function add(rank, weight) {
    if (weight > 0 && Number.isFinite(weight))
      keys.set(rank, (keys.get(rank) ?? 0) + weight);
  }
  for (const { label, weight = 1 } of votes) {
    if (!Number.isSafeInteger(label) || label < 2 || !(weight > 0)) continue;
    if (!zeroSpectrum) {
      add(primePitch(label).rank, weight);
      continue;
    }
    const row = zeroSpectrum.get(label);
    if (!row) continue;
    for (let rank = 0; rank < row.length; rank++) add(rank, weight * row[rank]);
  }
  let total = 0;
  for (const weight of keys.values()) total += weight;
  return Array.from(keys, ([rank, contribution]) => ({
    rank, frequency: hertz(21 + rank), contribution, level: 0.8 * (contribution / total),
  }));
}

// Paley's 44 x 44 matrix, doubled to fit the 88 keys. Distinct rows
// are orthogonal: 44 equal signs and 44 opposite signs in every pair.
const squares = new Set(Array.from({ length: 21 }, (_, i) => (i + 1) ** 2 % 43));
function polarity(row, rank) {
  const i = row >> 1, j = rank >> 1;
  const base = !i || !j || squares.has((j - i + 43) % 43) ? 1 : -1;
  // Interleave the two halves. Flip alternate row pairs so even the
  // first pitch can oppose another bud.
  return base * ((row & rank & 1) ? -1 : 1) * (i % 2 ? -1 : 1);
}

// Prefer the bud's own row. Resolve simultaneous collisions without ever
// changing a sounding bud's phase, even if all 88 rows are already in use.
function phaseRow(held, preferred) {
  const users = new Uint32Array(88);
  for (const chord of held.values()) users[chord.row]++;
  let best = preferred % users.length;
  for (let k = 1; users[best] && k < users.length; k++) {
    const row = (preferred + k) % users.length;
    if (users[row] < users[best]) best = row;
  }
  return best;
}

export function budPiano(doc, signal, invalidate, { onInput, onStop, zeroSpectrum, buds } = {}) {
  const active = new Map(), chords = new Set();
  const point = new Vector3();
  let session, listener, locate;

  // The listener faces down camera -Z. Fit the visible frustum to
  // the sound stage, preserving depth even for a bud moving offscreen.
  function position(chord, context, initial) {
    const panner = chord.panner;
    if (!panner || !locate(chord.node, point)) return;
    point.applyMatrix4(listener.matrixWorldInverse).divideScalar(listener.position.length());
    const projection = listener.projectionMatrix.elements;
    point.x *= projection[0];
    point.y *= projection[5];
    const now = context.currentTime;
    function move(param, value) {
      if (initial) param.setValueAtTime(value, now);
      else param.setTargetAtTime(value, now, 128 / context.sampleRate);
    }
    move(panner.positionX, point.x);
    move(panner.positionY, point.y);
    move(panner.positionZ, point.z);
  }

  function spatialize(camera, readPosition) {
    listener = camera;
    locate = readPosition;
    for (const chord of chords) position(chord, session.context, false);
  }

  function stop() {
    onStop?.();
    if (!session) return;
    for (const chord of chords) {
      chord.envelope.disconnect();
      chord.panner?.disconnect();
    }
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
      held: new Map(), waiting: new Set(), tones: new Map() };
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
    chord.envelope.disconnect();
    chord.panner?.disconnect();
    if (![...chords].some(other => other.node === chord.node)) active.delete(chord.node);
    if (!chords.size) {
      session.read = undefined;
      if (!session.armed) session.context.suspend().catch(() => {});
    }
    invalidate();
  }

  // Every bud retains its own spectral weights, envelope and 3D position.
  function voice(player, node, notes) {
    const { context } = player;
    if (!player.output) connect(player);
    player.read ??= spectrumReader(context, player.analyser);
    const envelope = context.createGain();
    const chord = { node, notes, envelope };
    if (listener && context.createPanner) {
      const panner = chord.panner = context.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      position(chord, context, true);
      panner.connect(player.output);
    }
    envelope.connect(chord.panner ?? player.output);
    chords.add(chord);
    active.set(node, 1);
    return chord;
  }

  function oscillator(context, frequency) {
    const source = context.createOscillator();
    source.type = 'sine';
    source.frequency.value = frequency;
    return source;
  }

  function component(context, source, envelope, level) {
    const mix = context.createGain();
    mix.gain.value = level;
    source.connect(mix);
    mix.connect(envelope);
    return mix;
  }

  // A shared clock per pitch keeps opposite polarities exactly aligned
  // even for staggered contacts. Each bud keeps its own spatial path.
  // The audio clock ends each bud independently, including on a still frame.
  function hold(player, node, notes) {
    const { context, tones } = player;
    const chord = voice(player, node, notes);
    const identity = buds?.get(node);
    chord.row = phaseRow(player.held, identity ? Math.floor(identity.prime / 2) : node);
    // Screen distance controls loudness. Keep HRTF direction without
    // applying a second, unrelated falloff from camera depth.
    if (chord.panner) chord.panner.rolloffFactor = 0;
    const gate = chord.gate = context.createConstantSource();
    gate.offset.value = chord.envelope.gain.value = 0;
    gate.connect(chord.envelope.gain);
    const routes = notes.map(({ rank, frequency, level }) => {
      let tone = tones.get(rank);
      if (!tone) {
        tone = { source: oscillator(context, frequency), users: 0 };
        tones.set(rank, tone);
      }
      tone.users++;
      const signed = polarity(chord.row, rank) * level;
      return { rank, tone, mix: component(context, tone.source, chord.envelope, signed) };
    });
    gate.onended = () => {
      if (player !== session) return;
      gate.disconnect();
      for (const { rank, tone, mix } of routes) {
        tone.source.disconnect(mix);
        mix.disconnect();
        if (!--tone.users) {
          tone.source.stop();
          tones.delete(rank);
        }
      }
      finish(chord);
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
    const end = at + 0.012;
    chord.ramp = { at, end, from, to };
    offset.setValueAtTime(from, at);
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
    let remaining = notes.length;
    const sources = notes.map(({ frequency, level }) => {
      const source = oscillator(context, frequency);
      const mix = component(context, source, chord.envelope, level * (reply ? 0.6 : 1));
      source.onended = () => {
        source.disconnect();
        mix.disconnect();
        if (!--remaining) finish(chord);
      };
      return source;
    });
    const when = context.currentTime + 0.01, end = chord.end = when + duration;
    const gain = chord.envelope.gain;
    gain.setValueAtTime(0, when);
    gain.linearRampToValueAtTime(1, when + Math.min(0.012, duration / 3));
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

  // A trusted gesture can enable Web Audio, but never selects a bud.
  // Cancel any deferred onset before resuming so unlocking stays silent.
  function unlock() {
    if (signal.aborted || doc.hidden) return;
    try {
      const player = session ??= open();
      player.pending = undefined;
      player.waiting.clear();
      if (player.context.state !== 'running') player.context.resume().catch(() => {});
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
        const notes = budVoices(votes[id], zeroSpectrum);
        if (notes.length) fresh.push(hold(player, id, notes));
      }
      waiting.clear();
      const at = context.currentTime;
      for (const tone of player.tones.values()) {
        if (tone.started) continue;
        tone.source.start(at);
        tone.started = true;
      }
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
  return { unlock, play, updateContacts, answer, spatialize, sample, stop, active };
}

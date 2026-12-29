import { Vector3 } from 'three';
import { hertz, primePitch } from '../chamber/voices.js';
import { spectrumReader } from './resonance.js';

// Sum the zero weights of all voting primes at each pitch before
// normalizing. Equal pitches reinforce one sine, regardless of provenance.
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

export function budPiano(doc, signal, invalidate, { onInput, onStop, zeroSpectrum } = {}) {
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
    return { context: new AudioContext({ latencyHint: 'interactive' }) };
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
      session.damp = undefined;
      if (!session.armed) session.context.suspend().catch(() => {});
    }
    invalidate();
  }

  // For each bud synthesize envelope(t) × Σ level[k] sin(2π f[k] t).
  // Coincident buds share phase and frequency, but keep separate gains,
  // envelopes, positions and highlights. No threshold drops a quiet pitch.
  function strikeGroup(player, group, duration, reply = false) {
    const { context } = player;
    if (!player.output) connect(player);
    player.read ??= spectrumReader(context, player.analyser);
    const tones = new Map();
    for (const chord of group) {
      const envelope = chord.envelope = context.createGain();
      if (listener && context.createPanner) {
        const panner = chord.panner = context.createPanner();
        panner.panningModel = 'HRTF';
        panner.distanceModel = 'inverse';
        position(chord, context, true);
        panner.connect(player.output);
      }
      envelope.connect(chord.panner ?? player.output);
      chord.playing = chord.notes.length;
      for (const { rank, frequency, level } of chord.notes) {
        let tone = tones.get(rank);
        if (!tone) {
          const source = context.createOscillator(), outputs = [];
          source.type = 'sine';
          source.frequency.value = frequency;
          source.onended = () => {
            source.disconnect();
            for (const { mix, chord } of outputs) {
              mix.disconnect();
              if (!--chord.playing) finish(chord);
            }
          };
          tone = { source, outputs };
          tones.set(rank, tone);
        }
        const mix = context.createGain();
        mix.gain.value = level * (reply ? 0.6 : 1) / group.length;
        tone.source.connect(mix);
        mix.connect(envelope);
        tone.outputs.push({ mix, chord });
      }
    }

    // Choose the common onset after wiring the graph, even for a large group.
    const when = context.currentTime + 0.01, end = when + duration;
    const attack = Math.min(0.012, duration / 3), release = Math.min(0.14, duration / 3);
    if (!reply) player.damp?.(when);
    for (const chord of group) {
      chord.end = end;
      const gain = chord.envelope.gain;
      gain.setValueAtTime(0, when);
      gain.linearRampToValueAtTime(1, when + attack);
      gain.setValueAtTime(1, end - release);
      gain.linearRampToValueAtTime(0, end);
      chords.add(chord);
      active.set(chord.node, 1);
    }
    for (const { source } of tones.values()) {
      source.start(when);
      source.stop(end);
    }
    if (zeroSpectrum && !reply) player.damp = at => {
      if (at >= end - release) return;
      const until = at > when ? at + 0.035 : when;
      for (const chord of group) {
        const gain = chord.envelope.gain;
        gain.cancelScheduledValues(at);
        if (at > when) {
          gain.linearRampToValueAtTime(Math.min(1, (at - when) / attack), at);
          gain.linearRampToValueAtTime(0, until);
        } else gain.setValueAtTime(0, when);
        chord.end = until;
      }
      for (const { source } of tones.values()) source.stop(until);
    };
    invalidate();
  }

  function answer({ node, label, interval, due }) {
    const player = session;
    if (!due || !player?.armed || doc.hidden || player.context.state !== 'running') return false;
    const notes = budVoices([{ label }], zeroSpectrum);
    if (!notes.length) return false;
    strikeGroup(player, [{ node, notes }], Math.min(4, 2 * interval), true);
    return true;
  }

  // A trusted gesture can enable Web Audio, but never selects a bud.
  // Cancel any deferred onset before resuming so unlocking stays silent.
  function unlock() {
    if (signal.aborted || doc.hidden) return;
    try {
      const player = session ??= open();
      player.pending = undefined;
      if (player.context.state !== 'running') player.context.resume().catch(() => {});
    } catch { /* The drawing works without Web Audio. */ }
  }

  // All arrivals in one frame share the available gain. Keep a separate
  // spectrum, envelope, color and spatial position for every entering bud.
  async function playTogether(nodes, votes) {
    if (signal.aborted || doc.hidden || !nodes.length) return;
    const group = [];
    let player;
    try {
      player = session ??= open();
      const { context } = player;
      const now = performance.now();
      if (context.state !== 'running') {
        if (player.pending) return;
        const wake = player.pending = context.resume();
        try {
          await wake;
          if (session !== player || player.pending !== wake ||
              context.state !== 'running' || performance.now() - now > 150) return;
        } finally {
          if (player.pending === wake) player.pending = undefined;
        }
      }
      for (const node of nodes) {
        const notes = budVoices(votes[node], zeroSpectrum);
        if (notes.length) group.push({ node, notes });
      }
      if (!group.length) return;
      for (const chord of group) player.armed = onInput?.(chord.node, now / 1000);
      strikeGroup(player, group, 4);
    } catch {
      // Close a partially wired graph if the device becomes unavailable.
      if (player && session === player) stop();
    }
  }

  function play(node, votes) {
    return playTogether([node], { [node]: votes });
  }

  function sample(reduced) {
    if (!chords.size) return;
    const now = session.context.currentTime;
    active.clear();
    for (const { node, end } of chords) {
      const level = reduced ? 1 : Math.min(1, (end - now) / 0.35);
      active.set(node, Math.max(active.get(node) ?? 0, level));
    }
    if (!reduced) return session.read();
  }
  return { unlock, play, playTogether, answer, spatialize, sample, stop, active };
}

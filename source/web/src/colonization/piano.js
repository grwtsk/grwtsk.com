import { Vector3 } from 'three';
import { recording, strikes } from '../chamber/piano.js';
import { hertz, primePitch, voices } from '../chamber/voices.js';
import { spectrumReader } from './ambient.js';

// Sum each source prime's zero spectrum in proportion to its votes.
// Combine unisons before selecting a layer. Only standalone fields
// without a zero bank use the prime's direct keyboard mapping.
export function budVoices(votes, zeroSpectrum) {
  const keys = new Map();
  function add(rank, weight, prime) {
    const key = keys.get(rank);
    if (key) key.contribution += weight;
    else keys.set(rank, { prime, rank, frequency: hertz(21 + rank), contribution: weight });
  }
  for (const { label, weight = 1 } of votes) {
    if (!Number.isSafeInteger(label) || label < 2 || !(weight > 0)) continue;
    if (!zeroSpectrum) {
      add(primePitch(label).rank, weight, label);
      continue;
    }
    const row = zeroSpectrum.get(label);
    if (!row) continue;
    for (let rank = 0; rank < row.length; rank++) {
      if (row[rank]) add(rank, weight * row[rank], label);
    }
  }
  return voices([...keys.values()]);
}

// Fetch only the roots in a played chord. The portable build supplies
// the very same recordings inline and needs no server or network.
function samples(context, signal, doc) {
  const data = doc.getElementById('piano-samples');
  const embedded = data && JSON.parse(data.textContent);
  // A full spectrum may touch all 23 recordings. Decode each at most
  // once per session, at its native rate even on high-rate devices.
  let decoder;
  try { decoder = new OfflineAudioContext(2, 1, 32000); }
  catch { decoder = context; }
  const cache = new Map();
  async function decode(root) {
    const bytes = embedded
      ? Uint8Array.from(atob(embedded[root]), c => c.charCodeAt(0)).buffer
      : await recording(root, signal);
    if (!bytes || signal.aborted) return;
    const buffer = await decoder.decodeAudioData(bytes);
    if (buffer.numberOfChannels === 2 && Math.abs(buffer.duration - 12) < 0.1) return buffer;
  }
  return root => {
    if (!cache.has(root)) {
      cache.set(root, decode(root).catch(() => undefined).then(buffer => {
        if (buffer && !signal.aborted) return buffer;
        cache.delete(root);
      }));
    }
    return cache.get(root);
  };
}

// Sum the tuned piano components before shaping the sound. One envelope
// starts and releases the whole note within the shortest safe sample slot.
function combinedNote(context, output, notes, buffers, chord, ended) {
  const envelope = chord.envelope = context.createGain();
  envelope.connect(output);
  const parts = [];
  for (const [i, note] of notes.entries()) {
    if (!buffers[i]) continue;
    const source = context.createBufferSource(), mix = context.createGain();
    source.buffer = buffers[i];
    source.playbackRate.value = note.rate;
    mix.gain.value = note.level;
    source.connect(mix);
    mix.connect(envelope);
    source.onended = () => {
      source.disconnect();
      mix.disconnect();
      if (!--chord.playing) ended();
    };
    parts.push({ source, note });
  }
  if (!parts.length) return ended();
  const when = context.currentTime + 0.01;
  const end = chord.end = when + Math.min(...parts.map(p => p.note.remaining));
  const { attack, release } = parts[0].note;
  const gain = envelope.gain;
  gain.setValueAtTime(0, when);
  gain.linearRampToValueAtTime(1, when + attack);
  gain.setValueAtTime(1, end - release);
  gain.linearRampToValueAtTime(0, end);
  for (const { source, note } of parts) {
    source.start(when, note.offset);
    source.stop(end);
    chord.playing++;
  }
  // A fast sweep should leave one short release, not a stack of tails.
  return () => {
    const at = context.currentTime + 0.01;
    if (at >= end - release) return;
    if (at > when) {
      gain.cancelScheduledValues(at);
      gain.linearRampToValueAtTime(Math.min(1, (at - when) / attack), at);
      gain.linearRampToValueAtTime(0, at + 0.035);
    }
    chord.end = at > when ? at + 0.035 : when;
    for (const { source } of parts) source.stop(chord.end);
  };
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
    session.requests.abort();
    for (const chord of chords) chord.panner?.disconnect();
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
    const context = new AudioContext({ latencyHint: 'interactive' });
    const requests = new AbortController();
    const output = context.createDynamicsCompressor();
    output.threshold.value = -8;
    output.knee.value = 6;
    const analyser = context.createAnalyser();
    output.connect(analyser);
    analyser.connect(context.destination);
    return { context, output, analyser, requests, load: samples(context, requests.signal, doc) };
  }

  function finish(chord) {
    if (!chords.delete(chord)) return;
    if (session.damp === chord.damp) session.damp = undefined;
    chord.envelope?.disconnect();
    chord.panner?.disconnect();
    if (![...chords].some(other => other.node === chord.node)) active.delete(chord.node);
    if (!chords.size) {
      session.read = undefined;
      if (!session.armed) session.context.suspend().catch(() => {});
    }
    invalidate();
  }

  function sound(player, chord, notes, buffers) {
    const { context, output } = player;
    player.read ??= spectrumReader(context, player.analyser);
    if (listener && context.createPanner) {
      const panner = chord.panner = context.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      position(chord, context, true);
      panner.connect(output);
    }
    const damp = combinedNote(context, chord.panner ?? output, notes, buffers, chord, () => finish(chord));
    if (damp && zeroSpectrum && player.manual === chord) {
      player.damp?.();
      player.damp = chord.damp = damp;
    }
    if (chord.playing) invalidate();
  }

  // Decode ahead of the expected onset. A completion only fills its
  // own cue, never schedules sound. The next frame rechecks the winner.
  function answer({ node, label, interval, due }) {
    const player = session;
    if (!player?.armed || !player.ready || doc.hidden || player.context.state !== 'running') return false;
    if (player.cue?.label !== label) {
      // One predicted prime, with the same zero timbre as a manual strike.
      const components = budVoices([{ label }], zeroSpectrum);
      for (const component of components) component.level *= 0.6;
      const cue = player.cue = { label, components };
      Promise.all(components.map(c => player.load(c.root))).then(buffers => { cue.buffers = buffers; });
    }
    const cue = player.cue;
    if (!due || !cue.buffers) return false;
    player.cue = undefined;
    if (!cue.buffers.some(Boolean)) return true;
    const chord = { node, playing: 0 };
    chords.add(chord);
    active.set(node, 1);
    const notes = strikes({ voices: cue.components }, Math.min(4, 2 * interval));
    sound(player, chord, notes, cue.buffers);
    return true;
  }

  // A browser can defer resume() until a trusted gesture. Discard the
  // blocked entry before that gesture so it can never sound on unlock.
  function unlock() {
    if (!session?.pendingHover) return;
    session.pendingHover = undefined;
    session.context.resume().catch(() => {});
  }
  doc.addEventListener('pointerdown', unlock, { signal, capture: true });
  doc.addEventListener('keydown', unlock, { signal, capture: true });

  async function play(node, votes, hover = false) {
    if (signal.aborted || doc.hidden) return;
    const notes = strikes({ voices: budVoices(votes, zeroSpectrum) }, 4);
    if (!notes.length) return;
    const chord = { node, end: Infinity, playing: 0 };
    try {
      const player = session ??= open();
      const { context, load } = player;
      const now = performance.now();
      if (!hover) {
        player.pendingHover = undefined;
        const entry = player.lastHover;
        player.lastHover = undefined;
        // Landing and clicking in one motion should be a single strike.
        if (entry?.node === node && chords.has(entry) && now - entry.at < 120) return;
      } else if (context.state !== 'running') {
        if (player.pendingHover) return;
        const wake = player.pendingHover = context.resume();
        try {
          await wake;
          if (session !== player || player.pendingHover !== wake ||
              context.state !== 'running' || performance.now() - now > 150) return;
        } finally {
          if (player.pendingHover === wake) player.pendingHover = undefined;
        }
      }
      if (hover) {
        chord.at = now;
        player.lastHover = chord;
      }
      // Learn in gesture order, independently of network completion order.
      player.cue = undefined;
      player.manual = chord;
      player.ready = false;
      player.armed = onInput?.(node, now / 1000);
      chords.add(chord);
      active.set(node, 1);
      invalidate();
      const ready = hover ? undefined : context.resume();
      const [, buffers] = await Promise.all([ready, Promise.all(notes.map(n => load(n.root)))]);
      if (session !== player) return;
      // Still learn every gesture, but skip stale notes queued during decoding.
      if (zeroSpectrum && player.manual !== chord) return finish(chord);
      if (player.manual === chord) {
        player.ready = buffers.some(Boolean);
        if (player.armed && !player.ready) stop();
      }
      if (session === player) sound(player, chord, notes, buffers);
    } catch {
      if (session?.manual === chord && session.armed) stop();
      if (!chord.playing) finish(chord);
    }
  }

  function sample(reduced) {
    if (!chords.size) return;
    const now = session.context.currentTime;
    active.clear();
    let playing = false;
    for (const { node, end, playing: count } of chords) {
      const level = reduced ? 1 : Math.min(1, (end - now) / 0.35);
      active.set(node, Math.max(active.get(node) ?? 0, level));
      if (count) playing = true;
    }
    if (playing && !reduced) return session.read();
  }
  return { play, answer, spatialize, sample, stop, active };
}

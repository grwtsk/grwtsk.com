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

// Identical keys in a simultaneous attack can share one sample cursor.
// Fan out to separate gains before each bud's envelope and spatializer.
function combinedNote(context, output, notes, buffers, chord, ended, batch) {
  const envelope = chord.envelope = context.createGain();
  envelope.connect(output);
  const { when, sources } = batch;
  const available = notes.filter((_, i) => buffers[i]);
  const end = chord.end = when + Math.min(...available.map(n => n.remaining));
  const { attack, release } = available[0];
  const parts = [];
  for (const [i, note] of notes.entries()) {
    if (!buffers[i]) continue;
    const key = note.rank + '/' + note.offset + '/' + end;
    let part = sources.get(key);
    if (!part) {
      const source = context.createBufferSource(), outputs = [];
      source.buffer = buffers[i];
      source.playbackRate.value = note.rate;
      source.onended = () => {
        source.disconnect();
        for (const release of outputs) release();
      };
      part = { source, outputs, offset: note.offset, end };
      sources.set(key, part);
      parts.push(source);
    }
    const mix = context.createGain();
    mix.gain.value = note.level;
    part.source.connect(mix);
    mix.connect(envelope);
    chord.playing++;
    part.outputs.push(() => {
      mix.disconnect();
      if (!--chord.playing) ended();
    });
  }
  const gain = envelope.gain;
  gain.setValueAtTime(0, when);
  gain.linearRampToValueAtTime(1, when + attack);
  gain.setValueAtTime(1, end - release);
  gain.linearRampToValueAtTime(0, end);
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
    for (const source of parts) source.stop(chord.end);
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
    return { context, requests, dampers: new Set(), load: samples(context, requests.signal, doc) };
  }

  // Unlocking can leave a silent context. Connect the piano bus only when
  // an actual note is ready, independently of the microphone's analyser.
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
    session.dampers.delete(chord);
    chord.envelope?.disconnect();
    chord.panner?.disconnect();
    if (![...chords].some(other => other.node === chord.node)) active.delete(chord.node);
    if (!chords.size) {
      session.read = undefined;
      if (!session.armed) session.context.suspend().catch(() => {});
    }
    invalidate();
  }

  function sound(player, chord, notes, buffers, batch) {
    if (!buffers.some(Boolean)) return finish(chord);
    if (!player.output) connect(player);
    const { context, output } = player;
    player.read ??= spectrumReader(context, player.analyser);
    if (listener && context.createPanner) {
      const panner = chord.panner = context.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      position(chord, context, true);
      panner.connect(output);
    }
    const damp = combinedNote(context, chord.panner ?? output, notes, buffers, chord, () => finish(chord), batch);
    if (zeroSpectrum && !chord.reply) {
      chord.damp = damp;
      player.dampers.add(chord);
    }
    if (chord.playing) invalidate();
  }

  function strikeGroup(player, group, buffers) {
    const batch = { when: player.context.currentTime + 0.01, sources: new Map() };
    group.forEach((chord, i) => sound(player, chord, chord.notes, buffers[i], batch));
    for (const { source, offset, end } of batch.sources.values()) {
      source.start(batch.when, offset);
      source.stop(end);
    }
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
    const chord = { node, playing: 0, reply: true };
    chords.add(chord);
    active.set(node, 1);
    chord.notes = strikes({ voices: cue.components }, Math.min(4, 2 * interval));
    strikeGroup(player, [chord], [cue.buffers]);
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
    const group = [], token = Symbol();
    try {
      const player = session ??= open();
      const { context, load } = player;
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
        const notes = strikes({ voices: budVoices(votes[node], zeroSpectrum) }, 4);
        if (notes.length) group.push({ node, notes, end: Infinity, playing: 0 });
      }
      if (!group.length) return;
      player.cue = undefined;
      player.latest = token;
      player.ready = false;
      for (const chord of group) {
        for (const note of chord.notes) note.level /= group.length;
        player.armed = onInput?.(chord.node, now / 1000);
        chords.add(chord);
        active.set(chord.node, 1);
      }
      invalidate();
      const buffers = await Promise.all(group.map(c => Promise.all(c.notes.map(n => load(n.root)))));
      if (session !== player) return;
      // During a cold load discard stale frames, never siblings in this frame.
      if (zeroSpectrum && player.latest !== token) return group.forEach(finish);
      player.ready = buffers.some(row => row.some(Boolean));
      if (player.armed && !player.ready) return stop();
      if (player.ready) {
        for (const prior of player.dampers) prior.damp();
        player.dampers.clear();
      }
      strikeGroup(player, group, buffers);
    } catch {
      if (session?.latest === token && session.armed) stop();
      for (const chord of group) if (!chord.playing) finish(chord);
    }
  }

  function play(node, votes) {
    return playTogether([node], { [node]: votes });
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
  return { unlock, play, playTogether, answer, spatialize, sample, stop, active };
}

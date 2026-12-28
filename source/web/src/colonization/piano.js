import { Vector3 } from 'three';
import { recording, strikes } from '../chamber/piano.js';
import { primePitch, voices } from '../chamber/voices.js';
import { spectrumReader } from './ambient.js';

// Only source primes vote for this tip. Repeated votes and primes that
// share an 88-key residue add their weights before choosing a sample.
export function budVoices(votes) {
  const keys = new Map();
  for (const { label, weight = 1 } of votes) {
    if (!Number.isSafeInteger(label) || label < 2 || !(weight > 0)) continue;
    const pitch = primePitch(label);
    const key = keys.get(pitch.rank);
    if (key) key.contribution += weight;
    else keys.set(pitch.rank, { ...pitch, contribution: weight });
  }
  return voices([...keys.values()]);
}

// Fetch only the roots in a played chord. The portable build supplies
// the very same recordings inline and needs no server or network.
function samples(context, signal, doc) {
  const data = doc.getElementById('piano-samples');
  const embedded = data && JSON.parse(data.textContent);
  const cache = new Map(), loading = new Map();
  async function decode(root) {
    const bytes = embedded
      ? Uint8Array.from(atob(embedded[root]), c => c.charCodeAt(0)).buffer
      : await recording(root, signal);
    if (!bytes || signal.aborted) return;
    const buffer = await context.decodeAudioData(bytes);
    if (buffer.numberOfChannels === 2 && Math.abs(buffer.duration - 12) < 0.1) return buffer;
  }
  return root => {
    if (cache.has(root)) {
      const buffer = cache.get(root);
      cache.delete(root);
      cache.set(root, buffer);
      return buffer;
    }
    // A sweep can cross more roots than the decoded cache holds.
    // Share in-flight downloads until they finish, even during a sweep.
    if (!loading.has(root)) {
      const pending = decode(root).catch(() => undefined).then(buffer => {
        loading.delete(root);
        if (!buffer || signal.aborted) return;
        cache.set(root, buffer);
        if (cache.size > 12) cache.delete(cache.keys().next().value);
        return buffer;
      });
      loading.set(root, pending);
    }
    return loading.get(root);
  };
}

function startNote(context, output, note, buffer, when, ended) {
  const source = context.createBufferSource(), gain = context.createGain();
  source.buffer = buffer;
  source.playbackRate.value = note.rate;
  const end = when + note.remaining;
  gain.gain.setValueAtTime(0, when);
  gain.gain.linearRampToValueAtTime(note.level, when + note.attack);
  gain.gain.setValueAtTime(note.level, end - note.release);
  gain.gain.linearRampToValueAtTime(0, end);
  source.connect(gain);
  gain.connect(output);
  source.onended = () => {
    source.disconnect();
    gain.disconnect();
    ended();
  };
  source.start(when, note.offset);
  source.stop(end);
}

export function budPiano(doc, signal, invalidate, { onInput, onStop } = {}) {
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
    const when = context.currentTime + 0.01;
    chord.end = when;
    for (const [i, note] of notes.entries()) {
      if (!buffers[i]) continue;
      startNote(context, chord.panner ?? output, note, buffers[i], when, () => {
        if (!--chord.playing) finish(chord);
      });
      chord.playing++;
      chord.end = Math.max(chord.end, when + note.remaining);
    }
    if (!chord.playing) finish(chord);
    else invalidate();
  }

  // Decode ahead of the expected onset. A completion only fills its
  // own cue, never schedules sound. The next frame rechecks the winner.
  function answer({ node, label, interval, due }) {
    const player = session;
    if (!player?.armed || !player.ready || doc.hidden || player.context.state !== 'running') return false;
    if (player.cue?.label !== label) {
      const voice = budVoices([{ label }])[0];
      voice.level = 0.48;
      const cue = player.cue = { label, voice };
      Promise.resolve(player.load(voice.root)).then(buffer => {
        cue.buffer = buffer;
        cue.loaded = true;
      });
    }
    const cue = player.cue;
    if (!due || !cue.loaded) return false;
    player.cue = undefined;
    // Advance past an unavailable recording without inventing a sound.
    if (!cue.buffer) return true;
    const chord = { node, playing: 0 };
    chords.add(chord);
    active.set(node, 1);
    const notes = strikes({ voices: [cue.voice] }, Math.min(4, 2 * interval));
    sound(player, chord, notes, [cue.buffer]);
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
    const notes = strikes({ voices: budVoices(votes) }, 4);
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

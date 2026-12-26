import { localSeconds } from './score/time.js';
import { unpackWindow } from './score/ordinate-memory.js';
import { createScore } from './score/closed-points.js';
import { createTransport } from './score/transport.js';
import { draw } from './polar.js';
import { keyLevels, measure } from './meter.js';
import { createFrames } from './frames.js';
import { fallbackTone, preparePiano, roots, strikes } from './piano.js';

function createAudio(signal, opening) {
  let context, suspension, piano;
  const fallback = new Map();
  const sources = new Set();
  function open() {
    clearTimeout(suspension);
    context ??= new AudioContext();
    const device = context.resume();
    piano ??= preparePiano(context, signal, opening);
    return Promise.all([device, piano.ready]).then(() => {
      // Generate missing roots before reading the scheduling clock. A slow
      // network must not stagger the onset of notes in the first chord.
      if (signal.aborted) return;
      for (const root of roots) {
        if (piano.buffers.has(root) || fallback.has(root)) continue;
        const buffer = fallbackTone(context, root);
        measure(buffer);
        fallback.set(root, buffer);
      }
    });
  }

  // currentTime is ahead of the device. Estimate the sample actually at
  // the speakers, including the time since the latest device timestamp.
  function heard() {
    const now = context.currentTime;
    const stamp = context.getOutputTimestamp?.();
    if (stamp?.performanceTime > 0) {
      const age = (performance.now() - stamp.performanceTime) / 1000;
      if (age >= 0 && age < 1) return Math.min(now, stamp.contextTime + age);
    }
    return Math.max(0, now - (context.outputLatency || 0));
  }

  function schedule(frame, duration, boundary, offset) {
    const notes = strikes(frame, duration, offset);
    // A single sample-accurate onset, even for repeated roots and unisons.
    for (const note of notes) playVoice(note, boundary);
    return { notes, when: boundary };
  }

  function playVoice(note, when) {
    const { root, attack, release, remaining, level } = note;
    const recording = piano.buffers.get(root);
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = recording ?? fallback.get(root);
    source.playbackRate.setValueAtTime(note.rate, when);
    for (const bend of note.bends)
      source.playbackRate.linearRampToValueAtTime(bend.rate, when + bend.time);
    source.connect(gain).connect(context.destination);
    const rise = Math.min(attack, remaining / 3);
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(level, when + rise);
    gain.gain.setValueAtTime(level, when + Math.max(rise, remaining - release));
    gain.gain.linearRampToValueAtTime(0, when + remaining);
    const item = { source, gain, when, end: when + remaining };
    sources.add(item);
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      sources.delete(item);
    };
    note.meter = measure(source.buffer);
    note.sampleOffset = recording ? note.offset : note.position;
    source.start(when, note.sampleOffset);
    source.stop(item.end);
  }

  // Drop the unheard day queue when a performer requests a solo. Let
  // the event already at the speakers complete its envelope and turn.
  function cancelFrom(when) {
    for (const item of sources) {
      if (item.when < when) continue;
      item.source.stop(context.currentTime);
      sources.delete(item);
    }
  }

  function hush(suspend = true) {
    if (!context || context.state === 'closed') return;
    clearTimeout(suspension);
    const now = context.currentTime;
    for (const { source, gain, when, end } of sources) {
      if (when >= now) {
        source.stop(now);
        continue;
      }
      if (gain.gain.cancelAndHoldAtTime) gain.gain.cancelAndHoldAtTime(now);
      else gain.gain.cancelScheduledValues(now);
      gain.gain.setTargetAtTime(0, now, 0.004);
      source.stop(Math.min(end, now + 0.025));
    }
    sources.clear();
    if (!suspend) return;
    // Let the short release finish before idling the audio device.
    suspension = setTimeout(() => {
      if (context.state === 'running') context.suspend().catch(() => {});
    }, 35);
  }
  function close() {
    clearTimeout(suspension);
    if (context && context.state !== 'closed') context.close();
  }
  return { open, heard, clock: () => context.currentTime, schedule, cancelFrom, hush, close };
}

export function createPlayer({ field, banks, onFrame, onError, initialPrime }) {
  const life = new AbortController();
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const inputCount = banks.affine.snapshot().userCount;
  let displayed, playing, lastDark, levels, elapsed, when, seconds, progress, turn, geometry;
  function render(event, running, history, queue) {
    const changed = displayed !== event || running !== playing || lastDark !== dark.matches;
    displayed = event;
    playing = running;
    lastDark = dark.matches;
    seconds = running && event?.playback ? event.seconds : undefined;
    if (event) {
      ({ elapsed, when, progress, turn } = event);
      if (event.playback) {
        levels = keyLevels(event.playback.notes, elapsed);
      } else if (!running && event.when == null) {
        // Before the first gesture, preview the chord at its attack.
        // Decoded sample envelopes are available once playback begins.
        levels = keyLevels(strikes(event.frame, event.duration), 0.04).map(v => v * 0.01);
      } else {
        levels = new Float64Array(88);
      }
    } else levels = new Float64Array(88);
    geometry = draw(field, levels, dark.matches, reduced.matches, event?.frame, history, queue, progress, turn);
    if (changed) onFrame({ dark: dark.matches, running, pending: !event });
  }

  const ready = () => player.ready();
  const score = createScore({ ordinates: banks.ordinates, ready, onError });
  const frames = createFrames({ ready, onError });
  const audio = createAudio(life.signal, banks.opening);
  const player = createTransport({
    score, audio, render, onError, makeFrame: frames.at, prefetch: frames.prefetch,
  });
  const options = { signal: life.signal };
  dark.addEventListener('change', player.refresh, options);
  reduced.addEventListener('change', player.refresh, options);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (playing) player.sync();
    else player.refresh();
  }, options);
  // A shared solo link goes through the same detector as a live cue.
  // Invalid anchors leave the default day performance available.
  if (initialPrime !== undefined) player.selectPrime(initialPrime).catch(ready);
  else player.ready();

  return {
    toggle: player.toggle,
    async command({ name, prime }) {
      if (name === 'select_prime' || name === 'next_prime') {
        const cue = await (name === 'select_prime' ? player.selectPrime(prime) : player.nextPrime());
        return { ...cue, primes: [cue.prime], keys: [cue.prime % 88] };
      }
      if (name === 'follow_day') return player.followDay();
      if (name === 'pause') player.pause();
      else if (name !== 'get_state') throw new RangeError('Unknown instrument command');
      if (!displayed) throw new Error('No active spectrum');
      const { p, next, modes, voices } = displayed.frame;
      return {
        mode: player.mode, running: playing, prime: p, next, turn, progress,
        primes: voices.map(v => v.prime), keys: voices.map(v => v.rank),
        modes, bits: displayed.block.bits,
      };
    },
    refresh: player.refresh,
    get running() { return playing; },
    snapshot() {
      if (!displayed) return null;
      const { block, frame } = displayed;
      const { p, next, modes } = frame;
      return {
        inputCount,
        running: playing,
        prime: p,
        next,
        cursor: displayed.solo ? p : progress === 1 ? next : p * Math.exp(progress * Math.log(next / p)),
        height: block.high,
        count: block.count,
        bits: block.bits,
        modes,
        seconds: seconds ?? localSeconds(),
        elapsed, when, progress, turn, mode: player.mode, geometry: structuredClone(geometry),
        levels: levels.slice(),
        voiceCount: frame.voices.length,
        primes: frame.voices.map(v => v.prime),
        traceCount: frame.trace.count,
        traceBins: frame.trace.bins.length,
        outsideCount: frame.outsideCount,
        // Ranks are a contiguous prefix. Only materialize them for an
        // explicit diagnostic read, never for animation or scheduling.
        get ordinates() {
          return unpackWindow(block.memory).z.subarray(0, modes);
        },
        get trace() {
          return structuredClone(frame.trace);
        },
        get ranks() {
          const ranks = new Uint32Array(modes);
          for (let i = 0; i < modes; i++) ranks[i] = i;
          return ranks;
        },
      };
    },
    dispose() {
      life.abort();
      frames.dispose();
      player.dispose();
      displayed = null;
    },
  };
}

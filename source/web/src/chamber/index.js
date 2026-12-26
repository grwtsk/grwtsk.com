import { createScore } from './score/closed-points.js';
import { createTransport } from './score/transport.js';
import { draw } from './primitive.js';
import { createFrames } from './frames.js';
import { fallbackTone, preparePiano, strikes } from './piano.js';

function createAudio(signal, opening) {
  let context, suspension, piano;
  const fallback = new Map();
  const sources = new Set();
  function open() {
    clearTimeout(suspension);
    context ??= new AudioContext();
    const device = context.resume();
    piano ??= preparePiano(context, signal, opening);
    return Promise.all([device, piano.ready]);
  }

  function schedule(frame, duration, boundary, offset) {
    const notes = strikes(frame, duration, offset);
    for (const { root } of notes) {
      if (!piano.buffers.has(root) && !fallback.has(root)) fallback.set(root, fallbackTone(context, root));
    }
    // A single sample-accurate onset, even for repeated roots and unisons.
    for (const note of notes) playVoice(note, boundary);
    return boundary;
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
    source.start(when, recording ? note.offset : note.position);
    source.stop(item.end);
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
  return { open, clock: () => context.currentTime, schedule, hush, close };
}

export function createPlayer({ field, banks, onFrame, onError }) {
  const life = new AbortController();
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const inputCount = banks.affine.snapshot().userCount;
  let displayed, playing, lastDark;
  function render(event, running) {
    const changed = displayed !== event || running !== playing || lastDark !== dark.matches;
    displayed = event;
    playing = running;
    lastDark = dark.matches;
    if (event) draw(field, event.frame, reduced.matches ? 0 : event.progress, dark.matches);
    if (changed) onFrame({ dark: dark.matches, running, pending: !event });
  }

  const ready = () => player.ready();
  const score = createScore({ ordinates: banks.ordinates, ready, onError });
  const frames = createFrames({ ready, onError });
  const audio = createAudio(life.signal, banks.opening);
  const player = createTransport({
    score, audio, render, onError, makeFrame: frames.at, prefetch: frames.prefetch,
  });
  const observer = new ResizeObserver(player.refresh);
  observer.observe(field);
  const options = { signal: life.signal };
  dark.addEventListener('change', player.refresh, options);
  reduced.addEventListener('change', player.refresh, options);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) player.sync();
  }, options);
  player.ready();

  return {
    toggle: player.toggle,
    snapshot() {
      if (!displayed) return null;
      const { block, frame, progress } = displayed;
      const { p, next, modes } = frame;
      return {
        inputCount,
        running: playing,
        prime: p,
        next,
        cursor: progress === 1 ? next : p * Math.exp(progress * Math.log(next / p)),
        height: block.high,
        count: block.count,
        bits: block.bits,
        modes,
        seconds: displayed.start + progress * displayed.duration,
        voiceCount: frame.voices.length,
        outsideCount: frame.outsideCount,
        // Ranks are a contiguous prefix. Only materialize them for an
        // explicit diagnostic read, never for animation or scheduling.
        get ranks() {
          const ranks = new Uint32Array(modes);
          for (let i = 0; i < modes; i++) ranks[i] = i;
          return ranks;
        },
      };
    },
    dispose() {
      life.abort();
      observer.disconnect();
      frames.dispose();
      player.dispose();
      displayed = null;
    },
  };
}

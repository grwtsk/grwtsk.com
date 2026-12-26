import { createScore } from './score/closed-points.js';
import { createTransport } from './score/transport.js';
import { draw } from './primitive.js';
import { sampleRate } from './additive.js';
import { createFrames } from './frames.js';
import { preparePiano, strike } from './piano.js';

function createAudio(signal) {
  let context, suspension, piano;
  const sources = new Set();
  function open() {
    clearTimeout(suspension);
    context ??= new AudioContext();
    const device = context.resume();
    piano ??= preparePiano(context, signal);
    return Promise.all([device, piano.ready]);
  }

  function play(buffer, when, { offset, remaining, rate = 1, level = 1, attack = 0, release = 0 }) {
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    source.connect(gain).connect(context.destination);
    gain.gain.setValueAtTime(attack ? 0 : level, when);
    const rise = Math.min(attack, remaining / 3);
    if (rise) gain.gain.linearRampToValueAtTime(level, when + rise);
    if (release) {
      gain.gain.setValueAtTime(level, when + Math.max(rise, remaining - release));
      gain.gain.linearRampToValueAtTime(0, when + remaining);
    }
    const item = { source, gain, when };
    sources.add(item);
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      sources.delete(item);
    };
    source.start(when, offset, remaining * rate);
  }

  function schedule(frame, duration, boundary, offset) {
    const buffer = context.createBuffer(1, frame.pcm.length, sampleRate);
    buffer.copyToChannel(frame.pcm, 0);
    const now = context.currentTime;
    const when = boundary == null ? now + 0.05 : boundary < now ? now + 0.004 : boundary;
    play(buffer, when, { offset, remaining: duration - offset, attack: offset ? 0.015 : 0 });
    const note = strike(frame, duration, offset);
    const sample = note && piano.buffers.get(note.root);
    if (sample) play(sample, when, note);
    return when;
  }

  function hush() {
    if (!context || context.state === 'closed') return;
    clearTimeout(suspension);
    const now = context.currentTime;
    for (const { source, gain, when } of sources) {
      if (when >= now) {
        source.stop(now);
        continue;
      }
      if (gain.gain.cancelAndHoldAtTime) gain.gain.cancelAndHoldAtTime(now);
      else gain.gain.cancelScheduledValues(now);
      gain.gain.setTargetAtTime(0, now, 0.004);
      source.stop(now + 0.025);
    }
    sources.clear();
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
  const player = createTransport({ score, audio: createAudio(life.signal), render, onError, makeFrame: frames.at });
  const observer = new ResizeObserver(player.refresh);
  observer.observe(field);
  const options = { signal: life.signal };
  dark.addEventListener('change', player.refresh, options);
  reduced.addEventListener('change', player.refresh, options);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) player.pause();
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

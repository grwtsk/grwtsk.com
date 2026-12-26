import { createScore } from './score/closed-points.js';
import { createTransport } from './score/transport.js';
import { draw } from './primitive.js';
import { sampleRate } from './additive.js';
import { createFrames } from './frames.js';

function createAudio() {
  let context, suspension;
  const sources = new Set();
  function open() {
    clearTimeout(suspension);
    context ??= new AudioContext();
    return context.resume();
  }

  function schedule({ pcm }, duration, boundary, offset) {
    const buffer = context.createBuffer(1, pcm.length, sampleRate);
    buffer.copyToChannel(pcm, 0);
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.connect(gain).connect(context.destination);
    const now = context.currentTime;
    const when = boundary == null ? now + 0.05 : boundary < now ? now + 0.004 : boundary;
    if (offset) {
      gain.gain.setValueAtTime(0, when);
      gain.gain.linearRampToValueAtTime(1, when + 0.015);
    }
    const item = { source, gain };
    sources.add(item);
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      sources.delete(item);
    };
    source.start(when, offset, duration - offset);
    return when;
  }

  function hush() {
    if (!context || context.state === 'closed') return;
    clearTimeout(suspension);
    const now = context.currentTime;
    for (const { source, gain } of sources) {
      gain.gain.cancelScheduledValues(now);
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
  const player = createTransport({ score, audio: createAudio(), render, onError, makeFrame: frames.at });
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

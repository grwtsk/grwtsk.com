import { measure } from './meter.js';
import { hertz, roots } from './voices.js';
export { roots };

// VSCO 2 CE Upright Piano. Each stereo file holds soft, medium and strong
// strikes at 0, 4 and 8 seconds. Stop inside the silent guard before each cut.
const slot = 4;

export function strikes({ voices = [], wrapped = [], phrasing }, duration, elapsed = 0) {
  const ratios = (phrasing?.cents ?? [0, 0]).map(cents => 2 ** (cents / 1200));
  const notes = [];
  for (const voice of [...voices, ...wrapped]) {
    const note = strike(voice, ratios, duration, elapsed);
    if (note) notes.push(note);
  }
  return notes;
}

// Linear ramps in playback rate have a piecewise quadratic sample cursor.
// Integrate each completed segment and the fraction already heard on resume.
function strike({ root, rate: pitch, layer, level, cents = 0 }, ratios, duration, elapsed) {
  const base = pitch * 2 ** (cents / 1200);
  const rates = ratios.map(ratio => base * ratio);
  const length = Math.min(duration, (slot - 0.075) / Math.max(...rates));
  if (elapsed >= length) return null;
  const step = length / (rates.length - 1);
  const bends = [];
  let position = 0, rate = rates[0];
  for (let i = 1; i < rates.length; i++) {
    const start = (i - 1) * step;
    const end = i * step;
    const heard = Math.max(0, Math.min(step, elapsed - start));
    if (heard > 0) {
      rate = rates[i - 1] + (rates[i] - rates[i - 1]) * (heard / step);
      position += heard * (rates[i - 1] + rate) / 2;
    }
    if (end > elapsed) bends.push({ time: end - elapsed, rate: rates[i] });
  }
  const remaining = length - elapsed;
  const release = Math.min(0.14, length / 3);
  return {
    root, rate, bends, position, offset: slot * layer + position,
    remaining, release: Math.min(remaining, release),
    attack: elapsed ? 0.015 : 0.002,
    level: level * Math.min(1, remaining / release),
  };
}

// A failed recording should neither interrupt the day nor expose the
// broadband control signal. Cache a quiet decaying tone at the same root.
export function fallbackTone(context, root) {
  const buffer = context.createBuffer(1, slot * 24000, 24000);
  const samples = buffer.getChannelData(0);
  const omega = 2 * Math.PI * hertz(root);
  for (let i = 0; i < samples.length; i++) {
    const t = i / buffer.sampleRate;
    samples[i] = 0.2 * Math.sin(omega * t) * Math.exp(-2 * t);
  }
  return buffer;
}

async function recording(root, signal) {
  try {
    const response = await fetch('/piano/' + root + '.mp3', { mode: 'same-origin', signal });
    return response.ok ? await response.arrayBuffer() : null;
  } catch {
    return null;
  }
}

// The circular response can reach any piano key at any local time.
export function preloadOpening(signal) {
  return new Map(roots.map(root => [root, recording(root, signal)]));
}

export function preparePiano(context, signal, opening = new Map()) {
  const buffers = new Map();
  // Decode once at the native rate when possible, independent of the output
  // device. Decode four recordings at a time and cache their energy curves.
  let decoder;
  try {
    decoder = new OfflineAudioContext(2, 1, 32000);
  } catch {
    decoder = context;
  }
  const later = roots.filter(root => !opening.has(root)).sort((a, b) => Math.abs(a - 65) - Math.abs(b - 65));
  const queue = [...opening.keys(), ...later];
  async function load() {
    while (queue.length && !signal.aborted) {
      const root = queue.shift();
      try {
        const bytes = await (opening.get(root) ?? recording(root, signal));
        if (!bytes || signal.aborted) continue;
        const buffer = await decoder.decodeAudioData(bytes);
        if (!signal.aborted && buffer.numberOfChannels === 2 && Math.abs(buffer.duration - 12) < 0.1) {
          measure(buffer);
          buffers.set(root, buffer);
        }
      } catch {
        // A missing or unsupported recording leaves the full spectral sum intact.
      }
    }
  }
  // Bound the initial wait. Later completions can join only at future crossings.
  const ready = new Promise(resolve => {
    const timeout = setTimeout(resolve, 2000);
    Promise.all(Array.from({ length: 4 }, load)).then(() => {
      clearTimeout(timeout);
      resolve();
    });
  });
  return { buffers, ready };
}

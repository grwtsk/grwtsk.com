// VSCO 2 CE Upright Piano. Each stereo file holds soft, medium and strong
// strikes at 0, 4 and 8 seconds. Stop inside the silent guard before each cut.
export const roots = Array.from({ length: 23 }, (_, i) => Math.min(108, 21 + i * 4));
const slot = 4;
const levels = [0.30, 0.42, 0.55];

// Linear ramps in playback rate have a piecewise quadratic sample cursor.
// Integrate each completed segment and the fraction already heard on resume.
export function strike({ pianoKey, p, next, phrasing }, duration, elapsed) {
  if (!Number.isInteger(pianoKey) || pianoKey < 21 || pianoKey > 108) return null;
  const root = roots.reduce((a, b) => Math.abs(b - pianoKey) < Math.abs(a - pianoKey) ? b : a);
  const base = 2 ** ((pianoKey - root) / 12);
  const rates = (phrasing?.cents ?? [0, 0]).map(cents => base * 2 ** (cents / 1200));
  const gap = next - p;
  const layer = gap <= 4 ? 0 : gap <= 12 ? 1 : 2;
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
    level: levels[layer] * Math.min(1, remaining / release),
  };
}

// A failed recording should neither interrupt the day nor expose the
// broadband control signal. Cache a quiet decaying tone at the same root.
export function fallbackTone(context, root) {
  const buffer = context.createBuffer(1, slot * 24000, 24000);
  const samples = buffer.getChannelData(0);
  const omega = 2 * Math.PI * 440 * 2 ** ((root - 69) / 12);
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

// Warm the four most immediate roots while the spectral bank is loading.
// These are download priorities only. The worker still determines each pitch.
export function preloadOpening(signal) {
  return new Map([65, 57, 53, 69].map(root => [root, recording(root, signal)]));
}

export function preparePiano(context, signal, opening = new Map()) {
  const buffers = new Map();
  // Decode once at the native rate when possible, independent of the output
  // device. Limit concurrent decodes and start near the center of the keyboard.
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
        if (!signal.aborted && buffer.numberOfChannels === 2 && Math.abs(buffer.duration - 12) < 0.1)
          buffers.set(root, buffer);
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

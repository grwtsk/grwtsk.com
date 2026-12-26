// VSCO 2 CE Upright Piano. Each stereo file holds soft, medium and strong
// strikes at 0, 4 and 8 seconds. Stop inside the silent guard before each cut.
export const roots = Array.from({ length: 23 }, (_, i) => Math.min(108, 21 + i * 4));
const slot = 4;
const levels = [0.30, 0.42, 0.55];

export function strike({ pianoKey, p, next }, duration, elapsed) {
  if (!Number.isInteger(pianoKey) || pianoKey < 21 || pianoKey > 108) return null;
  const root = roots.reduce((a, b) => Math.abs(b - pianoKey) < Math.abs(a - pianoKey) ? b : a);
  const rate = 2 ** ((pianoKey - root) / 12);
  const gap = next - p;
  const layer = gap <= 4 ? 0 : gap <= 12 ? 1 : 2;
  const length = Math.min(duration, (slot - 0.075) / rate);
  if (elapsed >= length) return null;
  // AudioBuffer offsets are in recording time, the transport is in score time.
  const remaining = length - elapsed;
  const release = Math.min(0.14, length / 3);
  return {
    root, rate, remaining, release: Math.min(remaining, release),
    attack: elapsed ? 0.015 : 0.002,
    offset: slot * layer + elapsed * rate,
    level: levels[layer] * Math.min(1, remaining / release),
  };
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

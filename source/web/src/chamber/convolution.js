import { hertz, voices } from './voices.js';

const size = 88;

// One turn is 88 semitones. Keep fractional bins continuous through C8/A0.
function deposit(bins, position, value) {
  // Avoid a second faint note from log2 roundoff at an exact key.
  if (Math.abs(position - Math.round(position)) < 1e-12) position = Math.round(position);
  const left = Math.floor(position);
  const i = ((left % size) + size) % size;
  const part = (position - left) * value;
  bins[i] += value - part;
  bins[(i + 1) % size] += part;
}

// Circular convolution in pitch space. A tap at +1 transposes the last
// bin into the first. This operates on the score before sampling the piano.
export function convolve(input, kernel) {
  const output = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    if (!kernel[i]) continue;
    for (let j = 0; j < size; j++)
      output[(i + j) % size] += kernel[i] * input[j];
  }
  return output;
}

export function createConvolver() {
  const power = new Float64Array(size);
  const phase = new Float64Array(size);

  function add(frequency, amplitude, signed) {
    const pitch = 12 * Math.log2(frequency / 27.5);
    deposit(power, pitch, amplitude * amplitude);
    deposit(phase, pitch, signed);
  }

  function finish(partials) {
    const direct = voices(partials);
    const total = direct.reduce((sum, v) => sum + v.contribution, 0);
    // Keep the folded pitch dominant. The chord supplies the remaining
    // transpositions, so the response changes with the aperture and beat.
    const kernel = new Float64Array(size);
    kernel[0] = total ? 0.75 : 1;
    if (total) for (const v of direct) {
      const pitch = 12 * Math.log2(v.frequency / 27.5);
      deposit(kernel, pitch, 0.25 * v.contribution / total);
    }

    const energy = convolve(power, kernel);
    const motion = convolve(phase, kernel);
    const returns = [];
    let strength = 0;
    for (let key = 0; key < size; key++) {
      if (!(energy[key] > 0)) continue;
      const contribution = Math.sqrt(energy[key]);
      strength += contribution;
      returns.push({ rank: key, frequency: hertz(21 + key), contribution });
    }
    // Preserve the individual in-range strikes and their velocity ratios.
    // Keep the convolved response within one quarter of the gain budget
    // while a direct chord is present. Both paths together peak at 0.8.
    const mix = total ? Math.min(0.25, strength / (strength + total)) : 1;
    const wrapped = voices(returns);
    for (const v of direct) v.level *= 1 - mix;
    for (const v of wrapped) {
      v.level *= mix;
      // Phase bends each returned key by at most 15 cents. The shared
      // timing and five-point pitch curve are still applied by the sampler.
      v.cents = 15 * Math.tanh(motion[v.rank] / v.contribution);
    }
    return { voices: direct, wrapped };
  }
  return { add, finish };
}

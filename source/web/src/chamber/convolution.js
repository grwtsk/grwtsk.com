import { finishAt } from './score/predictor.js';
import { hertz, voices } from './voices.js';

const size = 88;
const phi = (1 + Math.sqrt(5)) / 2;

// A single half-open turn gives distinct residues. The predictor supplies
// the ordered crossings and the replayed score at each integer, including
// the overlap between blocks. Only those detections can sound.
export function primeSet({ points, first, scores }, p) {
  const selected = [];
  for (const prime of points) {
    if (prime < 2 || prime > finishAt || prime < p - 44 || prime >= p + 44) continue;
    const score = scores[prime - first];
    if (Number.isFinite(score) && score > 2 / 3) selected.push({ prime, score });
  }
  return selected;
}

// Spread a spectral mode between its neighboring pitch bins on the circle.
function deposit(bins, position, value) {
  const left = Math.floor(position);
  const i = ((left % size) + size) % size;
  const part = (position - left) * value;
  bins[i] += value - part;
  bins[(i + 1) % size] += part;
}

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

  function finish(selected, p) {
    if (!selected.length) return [];
    // The weight falls by 1/φ per 11 cells in either direction, even
    // across the residue seam.
    const chord = selected.map(({ prime, score }) => {
      const rank = prime % size;
      const contribution = score * phi ** (-Math.abs(prime - p) / 11);
      return { prime, score, rank, contribution, frequency: hertz(21 + rank) };
    });

    // Every ordinate affects the circular response. The selected crossings
    // supply a quarter of the kernel, the rest stays at zero displacement.
    const kernel = new Float64Array(size);
    kernel[0] = 0.75;
    const total = chord.reduce((sum, v) => sum + v.contribution, 0);
    for (const v of chord) kernel[v.rank] += 0.25 * v.contribution / total;
    const energy = convolve(power, kernel);
    const motion = convolve(phase, kernel);
    const rms = Math.sqrt(power.reduce((sum, x) => sum + x, 0) / size);

    // Read only the detected residues. Energy and signed phase color their
    // velocities within ±30%, preserving the notes even in a quiet bin.
    if (rms > 0) for (const v of chord) {
      const amplitude = Math.sqrt(energy[v.rank]);
      const contrast = (amplitude - rms) / (amplitude + rms);
      const direction = amplitude ? Math.tanh(motion[v.rank] / amplitude) : 0;
      v.contribution *= 1 + 0.2 * contrast + 0.1 * direction;
    }
    return voices(chord);
  }
  return { add, finish };
}

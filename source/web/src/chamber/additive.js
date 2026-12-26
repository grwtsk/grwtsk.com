export const sampleRate = 16_000;
const tau = 2 * Math.PI;

// Type-1 nonuniform Fourier sum. Spread continuous frequencies onto a
// zero-padded grid using a compact Kaiser–Bessel kernel. The output uses
// only the first quarter of the transform, leaving a guard band for the
// kernel's rolloff. Width and polynomial degree control numerical error,
// independently of how many ordinates the aperture selected.
const width = 12;
const order = 10;
const beta = 0.975 * Math.PI * width * 0.75;

function i0(x) {
  let term = 1, sum = 1;
  for (let k = 1; ; k++) {
    term *= (x * x) / (4 * k * k);
    sum += term;
    if (term <= Number.EPSILON * sum) return sum;
  }
}
const scale = i0(beta);

// For each grid tap j, interpolate the kernel at Chebyshev nodes in the
// fractional bin coordinate d ∈ [-1, 1]. Store coefficients of d^k so a
// single matrix product can spread all the moments of an occupied bin.
function kernel() {
  const table = new Float64Array(width * order);
  const nodes = Array.from({ length: order }, (_, i) => Math.cos((Math.PI * (i + 0.5)) / order));
  for (const d of nodes) {
    const basis = new Float64Array(order);
    basis[0] = 1;
    for (const z of nodes) {
      if (z === d) continue;
      // Multiply the Lagrange basis polynomial by (X - z) / (d - z).
      for (let k = order - 1; k >= 0; k--) {
        basis[k] = ((k ? basis[k - 1] : 0) - z * basis[k]) / (d - z);
      }
    }
    for (let j = 0; j < width; j++) {
      const x = j + 1 - width / 2 - (d + 1) / 2;
      const weight = i0(beta * Math.sqrt(1 - (2 * x / width) ** 2)) / scale;
      for (let k = 0; k < order; k++) table[j * order + k] += weight * basis[k];
    }
  }
  return table;
}
const taps = kernel();

// Unnormalized positive-sign FFT, interleaved re/im. Decimation in
// frequency leaves the time samples in bit-reversed order.
function inverse(grid) {
  for (let half = grid.length / 2; half >= 2; half /= 2) {
    const c = Math.cos(tau / half), s = Math.sin(tau / half);
    for (let base = 0; base < grid.length; base += 2 * half) {
      let re = 1, im = 0;
      for (let i = base; i < base + half; i += 2) {
        const j = i + half;
        const x = grid[i] - grid[j], y = grid[i + 1] - grid[j + 1];
        grid[i] += grid[j];
        grid[i + 1] += grid[j + 1];
        grid[j] = re * x - im * y;
        grid[j + 1] = im * x + re * y;
        const next = re * c - im * s;
        im = im * c + re * s;
        re = next;
      }
    }
  }
}

// Stream every complex amplitude A exp(i phase) in pitch order. Memory
// depends on event duration, even for millions of nearly coincident tones.
export function createSum(duration) {
  const length = Math.round(sampleRate * duration);
  const n = 2 ** Math.ceil(Math.log2(Math.max(2 * width, 4 * length)));
  const grid = new Float64Array(2 * n);
  const moments = new Float64Array(2 * order);
  const binsPerHz = n / sampleRate;
  let bin = -1;

  function spread() {
    for (let j = 0; j < width; j++) {
      const offset = j * order;
      let re = 0, im = 0;
      for (let k = 0; k < order; k++) {
        re += moments[2 * k] * taps[offset + k];
        im += moments[2 * k + 1] * taps[offset + k];
      }
      const index = 2 * ((bin + j + 1 - width / 2) & (n - 1));
      grid[index] += re;
      grid[index + 1] += im;
    }
    moments.fill(0);
  }

  function add(hz, re, im) {
    const x = hz * binsPerHz;
    const index = Math.floor(x);
    if (index !== bin) {
      if (bin >= 0) spread();
      bin = index;
    }
    // Retain the sub-bin frequency. Coincident ranks add independently.
    const d = 2 * (x - index) - 1;
    for (let i = 0; i < moments.length; i += 2) {
      moments[i] += re;
      moments[i + 1] += im;
      re *= d;
      im *= d;
    }
  }

  function finish() {
    if (bin >= 0) spread();
    inverse(grid);
    const pcm = new Float32Array(length);
    const last = length - 1;
    let peak = 0, index = 0;
    for (let i = 0; i <= last; i++) {
      // Divide by the transform of the spreading kernel, then apply the
      // same attack, decay and release to the complete sum.
      const root = Math.sqrt(beta * beta - ((Math.PI * width * i) / n) ** 2);
      const correction = (scale * root) / (width * Math.sinh(root));
      const t = i / sampleRate;
      const gate = (1 - Math.exp(-25 * t)) * Math.exp((-3.6 * t) / duration);
      pcm[i] = grid[2 * index] * correction * gate * Math.min(1, (last - i) / (0.05 * sampleRate));
      peak = Math.max(peak, Math.abs(pcm[i]));
      // Advance the bit-reversed read index without an extra permutation.
      let bit = n >> 1;
      while (index & bit) {
        index ^= bit;
        bit >>= 1;
      }
      index |= bit;
    }
    if (peak > 0) {
      const gain = 0.32 / peak;
      for (let i = 0; i <= last; i++) pcm[i] *= gain;
    }
    return pcm;
  }

  return { add, finish };
}

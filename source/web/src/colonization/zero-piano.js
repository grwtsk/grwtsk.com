// Use the chamber's 17γ frequency scale and circular 88-key keyboard.
// Choose the nearest key before folding so the seam is also in tune.
export function zeroRank(height) {
  const key = Math.round(12 * Math.log2(17 * height / 27.5));
  return (key % 88 + 88) % 88;
}

// Each selected zero carries the same exp(iγ) phase as the vortex. Fold
// its frequency onto a key without rounding its phase. Keep the unphased
// mass separately so neither partial nor complete cancellation is undone.
export function projectPiano({ heights, picks, primes, offsets, counts }) {
  const rows = primes.map(() => new Float64Array(88 * 3));
  for (let i = 0; i < heights.length; i++) {
    const h = heights[i], start = 3 * zeroRank(h);
    const weight = 1 / (0.25 + h * h);
    const real = weight * Math.cos(h), imag = weight * Math.sin(h);
    for (let j = offsets[i]; j < offsets[i + 1]; j++) {
      const row = rows[picks[j]];
      row[start] += weight;
      row[start + 1] += real;
      row[start + 2] += imag;
    }
  }
  const selected = rows.filter((_, i) => counts[i]);
  const out = new DataView(new ArrayBuffer(selected.length * 88 * 3 * 4));
  let offset = 0;
  for (const row of selected) {
    for (const value of row) {
      out.setFloat32(offset, value, true);
      offset += 4;
    }
  }
  return new Uint8Array(out.buffer);
}

// Rows use the same ascending, nonempty prime order as projectBank.
// All three components share the prime's original mass denominator.
export function pianoRows(primes, packed) {
  const data = new DataView(Uint8Array.from(atob(packed), c => c.charCodeAt(0)).buffer);
  if (data.byteLength !== primes.length * 88 * 3 * 4) throw new RangeError('Invalid piano projection');
  const rows = new Map();
  let offset = 0;
  for (const [prime] of primes) {
    const mass = new Float64Array(88), real = new Float64Array(88), imag = new Float64Array(88);
    let sum = 0;
    for (let i = 0; i < mass.length; i++) {
      mass[i] = data.getFloat32(offset, true);
      real[i] = data.getFloat32(offset + 4, true);
      imag[i] = data.getFloat32(offset + 8, true);
      offset += 12;
      if (!(mass[i] >= 0 && Math.hypot(real[i], imag[i]) <= mass[i] * (1 + 2e-7)))
        throw new RangeError('Invalid pitch phasor');
      sum += mass[i];
    }
    if (!(sum > 0) || !Number.isFinite(sum)) throw new RangeError('Invalid prime spectrum');
    for (let i = 0; i < mass.length; i++) {
      mass[i] /= sum;
      real[i] /= sum;
      imag[i] /= sum;
    }
    rows.set(prime, { mass, real, imag });
  }
  return rows;
}

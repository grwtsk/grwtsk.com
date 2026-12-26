// The display has fixed resolution. Every selected occurrence enters a
// logarithmic band, even if several decode to the same frequency.
export const traceBands = 2048;

export function createTrace(low, high) {
  if (!(low > 0 && high > low && Number.isFinite(high)))
    throw new RangeError('Invalid spectral trace range');
  const bins = new Uint32Array(traceBands);
  const power = new Float64Array(traceBands);
  const real = new Float64Array(traceBands);
  const imag = new Float64Array(traceBands);

  // The packed ordinates are ordered. Advance the upper edge once per
  // band, avoiding a logarithm per rank and cumulative rounding at the rim.
  const ratio = high / low;
  let count = 0, band = 0, last = low;
  let edge = low * ratio ** (1 / traceBands);
  function add(frequency, amplitude, cosine, sine) {
    if (!(frequency >= last && frequency < high))
      throw new RangeError('Expected ordered frequencies inside the aperture');
    last = frequency;
    while (frequency >= edge && band < traceBands - 1) {
      band++;
      edge = low * ratio ** ((band + 1) / traceBands);
    }
    bins[band]++;
    power[band] += amplitude * amplitude;
    real[band] += amplitude * cosine;
    imag[band] += amplitude * sine;
    count++;
  }

  function finish() {
    return { count, low, high, bins, power, real, imag };
  }

  return { add, finish };
}

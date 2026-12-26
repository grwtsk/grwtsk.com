// The out-of-range Fourier sum is a control signal. Measure its energy over
// the nominal interval, without playing the inharmonic waveform itself.
export function expression(pcm, spill, motion, power) {
  let energy = 0, moment = 0;
  for (let i = 0; i < pcm.length; i++) {
    const value = pcm[i] * pcm[i];
    energy += value;
    moment += i * value;
  }
  if (!energy && !power) return { timing: 0, tempo: 0, cents: [0, 0, 0, 0, 0] };
  const centroid = energy ? moment / (pcm.length * energy) : 0.18;
  const balance = Math.tanh(5 * (centroid - 0.18));
  const norm = Math.sqrt(power) || 1;
  const timing = Math.tanh(spill / norm);
  const tempo = Math.tanh(2 * motion / norm + balance / 2);
  // Preserve the phase-derived fractional bend. Each voice returns to
  // its own exact pitch at release, irrespective of the sampled root.
  const pitch = 64.5 + 43.5 * Math.tanh(spill / (2 * norm));
  const fraction = pitch - Math.round(pitch);
  const cents = [
    24 * fraction + 10 * timing,
    12 * fraction - 8 * tempo + 4 * balance,
    6 * timing + 3 * balance,
    -4 * tempo,
    0,
  ];
  return { timing, tempo, cents };
}

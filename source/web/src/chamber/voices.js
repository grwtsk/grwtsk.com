// The upright has one recording every four semitones and a final C8.
export const roots = Array.from({ length: 23 }, (_, i) => Math.min(108, 21 + i * 4));
export const hertz = key => 440 * 2 ** ((key - 69) / 12);
export function primePitch(prime) {
  const rank = prime % 88;
  return { prime, rank, frequency: hertz(21 + rank) };
}
const low = hertz(21), high = hertz(108);
export const inRange = frequency => frequency >= low && frequency <= high;

// The nearest recording supplies the timbre. The playback rate restores
// the exact target key and the voice retains its detector identity.
export function voices(partials) {
  const chord = partials.filter(partial => inRange(partial.frequency));
  let strongest = 0, total = 0;
  for (const { contribution } of chord) {
    strongest = Math.max(strongest, contribution);
    total += contribution;
  }
  return chord.map(partial => {
    const { frequency, contribution } = partial;
    const key = 69 + 12 * Math.log2(frequency / 440);
    const root = roots.reduce((a, b) => Math.abs(b - key) < Math.abs(a - key) ? b : a);
    const velocity = strongest ? contribution / strongest : 0;
    const layer = Math.min(2, Math.floor(3 * velocity));
    // Preserve continuous dynamics between layers and leave headroom
    // even if every voice peaks on the same sample.
    const level = total ? 0.8 * (contribution / total) : 0;
    return { ...partial, velocity, layer, level, root, rate: frequency / hertz(root) };
  });
}

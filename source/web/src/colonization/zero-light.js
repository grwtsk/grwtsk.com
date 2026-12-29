import { pairsOf, pairSlot } from './space.js';

// Sample the complex field at the two endpoints and three interior stops.
// A zero contributes only to pairs in its own selection. At the source it
// has the vortex phase exp(iγ), then advances by γ per unit of curve travel.
const stops = 5;
const stride = 2 * stops;

export function projectLight({ primes, heights, counts, offsets, picks }) {
  // Match projectBank's compressed prime order even with empty columns.
  const selected = primes.flatMap((_, i) => counts[i] ? [i] : []).sort((a, b) => primes[a] - primes[b]);
  const index = new Int32Array(primes.length).fill(-1);
  selected.forEach((column, i) => { index[column] = i; });
  const common = new Uint32Array(pairsOf(selected.length));
  const fields = new Float64Array(common.length * stride);
  const wave = new Float64Array(stride);
  for (let row = 0; row < heights.length; row++) {
    const start = offsets[row], end = offsets[row + 1];
    if (end - start < 2) continue;
    for (let k = 0; k < stops; k++) {
      const angle = heights[row] * (1 + k / (stops - 1));
      wave[2 * k] = Math.cos(angle);
      wave[2 * k + 1] = Math.sin(angle);
    }
    for (let i = start + 1; i < end; i++) {
      const a = index[picks[i]];
      for (let j = start; j < i; j++) {
        const slot = pairSlot(a, index[picks[j]]);
        common[slot]++;
        for (let k = 0; k < stride; k++) fields[slot * stride + k] += wave[k];
      }
    }
  }

  // Unit mean power for independent phases. Never normalize the resultant
  // to unit length, which would erase the nulls and bright maxima.
  const out = new DataView(new ArrayBuffer(4 * fields.length));
  for (let i = 0; i < common.length; i++) {
    if (!common[i]) continue;
    const scale = Math.sqrt(common[i]);
    for (let j = i * stride; j < (i + 1) * stride; j++)
      out.setFloat32(4 * j, fields[j] / scale, true);
  }
  return new Uint8Array(out.buffer);
}

// Both directions of a contact share the same five samples. The renderer
// reads them outwards from whichever end emits the color.
export function lightRows(primes, packed) {
  const data = new DataView(Uint8Array.from(atob(packed), c => c.charCodeAt(0)).buffer);
  const count = pairsOf(primes.length);
  if (data.byteLength !== 4 * stride * count) throw new RangeError('Invalid light projection');
  const fields = new Float32Array(stride * count);
  for (let i = 0; i < fields.length; i++) {
    fields[i] = data.getFloat32(4 * i, true);
    if (!Number.isFinite(fields[i])) throw new RangeError('Invalid shared phase');
  }
  return Array.from({ length: count }, (_, i) => fields.subarray(i * stride, (i + 1) * stride));
}

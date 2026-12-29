import { pairsOf, pairSlot } from './space.js';
import { lightPeaks } from './light-peaks.js';

// Gather the ordinates of each pair in compact rows. A zero contributes
// only to pairs in its own selection, in projectBank's compressed order.
export function projectLight({ primes, heights, counts, offsets, picks }) {
  const selected = primes.flatMap((_, i) => counts[i] ? [i] : []).sort((a, b) => primes[a] - primes[b]);
  const index = new Int32Array(primes.length).fill(-1);
  selected.forEach((column, i) => { index[column] = i; });
  const common = new Uint32Array(pairsOf(selected.length));
  function gather(rows) {
    for (let row = 0; row < heights.length; row++) {
      const start = offsets[row], end = offsets[row + 1];
      for (let i = start + 1; i < end; i++) {
        const a = index[picks[i]];
        for (let j = start; j < i; j++) {
          const slot = pairSlot(a, index[picks[j]]);
          if (rows) rows[slot][common[slot]++] = heights[row];
          else common[slot]++;
        }
      }
    }
  }
  gather();
  const rows = Array.from(common, n => new Float64Array(n));
  common.fill(0);
  gather(rows);

  const fields = rows.map(lightPeaks);
  // One common exposure. Incoherent phases have mean power 1. Measure
  // the excess above that background in units of the bank's RMS contrast.
  const energy = fields.reduce((s, f) => s + f.energy, 0);
  const count = fields.reduce((s, f) => s + f.count, 0);
  const scale = energy ? Math.sqrt(energy / count) : 1;
  const size = fields.reduce((s, f) => s + 3 + f.knots.length, 0);
  const out = new DataView(new ArrayBuffer(4 * size));
  let pos = 0;
  for (const { source, knots } of fields) {
    out.setFloat32(pos, source[0], true);
    out.setFloat32(pos + 4, source[1], true);
    out.setUint32(pos + 8, knots.length / 3, true);
    pos += 12;
    for (let i = 0; i < knots.length; i++, pos += 4)
      out.setFloat32(pos, i % 3 === 1 ? knots[i] / scale : knots[i], true);
  }
  return new Uint8Array(out.buffer);
}

export function lightRows(primes, packed) {
  const data = new DataView(Uint8Array.from(atob(packed), c => c.charCodeAt(0)).buffer);
  let pos = 0;
  function read() {
    const value = data.getFloat32(pos, true);
    pos += 4;
    if (!Number.isFinite(value)) throw new RangeError('Invalid shared phase');
    return value;
  }
  const fields = Array.from({ length: pairsOf(primes.length) }, () => {
    const source = Float32Array.of(read(), read());
    const count = data.getUint32(pos, true);
    pos += 4;
    if (count < 2 || count > (data.byteLength - pos) / 12) throw new RangeError('Invalid peak count');
    const knots = new Float32Array(3 * count);
    for (let j = 0; j < knots.length; j += 3) {
      const t = knots[j] = read();
      if ((!j && t !== 0) || (j && t <= knots[j - 3]) || (j + 3 === knots.length && t !== 1))
        throw new RangeError('Invalid light position');
      knots[j + 1] = read();
      knots[j + 2] = read();
    }
    return { source, knots };
  });
  if (pos !== data.byteLength) throw new RangeError('Invalid light projection');
  return fields;
}

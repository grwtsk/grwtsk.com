// Use the chamber's 17γ frequency scale and circular 88-key keyboard.
// Choose the nearest key before folding so the seam is also in tune.
export function zeroRank(height) {
  const key = Math.round(12 * Math.log2(17 * height / 27.5));
  return (key % 88 + 88) % 88;
}

// Run only at build time. Reuse the five actual selections for every
// zero. Accumulate in double precision before packing one row per prime.
export function projectPiano({ heights, picks, primes, count, counts }) {
  const rows = primes.map(() => new Float64Array(88));
  for (let i = 0; i < heights.length; i++) {
    const h = heights[i], rank = zeroRank(h);
    const power = 1 / (0.25 + h * h);
    for (let j = i * count; j < (i + 1) * count; j++) rows[picks[j]][rank] += power;
  }
  const selected = rows.filter((_, i) => counts[i]);
  const out = new DataView(new ArrayBuffer(selected.length * 88 * 4));
  let offset = 0;
  for (const row of selected) {
    for (const energy of row) {
      out.setFloat32(offset, energy, true);
      offset += 4;
    }
  }
  return new Uint8Array(out.buffer);
}

// Rows use the same ascending, nonempty prime order as projectBank.
// Normalize separately so a prime's loudness still comes from its votes.
export function pianoRows(primes, packed) {
  const data = new DataView(Uint8Array.from(atob(packed), c => c.charCodeAt(0)).buffer);
  if (data.byteLength !== primes.length * 88 * 4) throw new RangeError('Invalid piano projection');
  const rows = new Map();
  let offset = 0;
  for (const [prime] of primes) {
    const row = new Float64Array(88);
    let sum = 0;
    for (let i = 0; i < row.length; i++) {
      row[i] = data.getFloat32(offset, true);
      offset += 4;
      sum += row[i];
    }
    if (!(sum > 0) || !Number.isFinite(sum)) throw new RangeError('Invalid prime spectrum');
    rows.set(prime, row.map(x => x / sum));
  }
  return rows;
}

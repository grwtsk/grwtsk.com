// Columns are anonymous. Each row is the set of columns selected by one
// zero. The diagonal counts selections, off-diagonal entries count co-picks.
export function collisionGraph(width) {
  const counts = new Uint32Array(width * width);

  // Accept a range so the packed bank needs no per-row allocations.
  function record(row, start = 0, end = row.length) {
    for (let i = start; i < end; i++) {
      const p = row[i];
      if (!Number.isInteger(p) || p < 0 || p >= width) throw new RangeError('Invalid column');
      counts[p * width + p]++;
      for (let j = start; j < i; j++) {
        const q = row[j];
        if (p === q) throw new RangeError('Duplicate point in a frame');
        counts[p * width + q]++;
        counts[q * width + p]++;
      }
    }
  }

  function profile(p) {
    // Each unordered pair of selecting zeros is one collision. A pair
    // shared by p and q occurs in the intersection of their selecting rows.
    const mass = Number(pairs(counts[p * width + p]));
    if (!Number.isSafeInteger(mass)) throw new RangeError('Inexact collision mass');
    let shared = 0n, squares = 0n;
    for (let q = 0; q < width; q++) {
      if (q === p) continue;
      const w = pairs(counts[p * width + q]);
      shared += w;
      squares += w * w;
    }
    // Concentration is the sum of squared shares, or zero when isolated.
    // Both parts can exceed 53 bits. Keep the fraction exact through ranking.
    return { mass, numerator: squares, denominator: shared === 0n ? 1n : shared * shared };
  }

  function colors() {
    const profiles = Array.from({ length: width }, (_, p) => profile(p));
    const active = profiles.filter(p => p.mass > 0);
    return profiles.map(p => {
      if (!p.mass) return { mass: 0, hue: null };
      // Centered ranks count strictly smaller minus strictly larger values.
      // Ties contribute zero on either axis, including the all-tied case.
      let x = 0, y = 0;
      for (const q of active) {
        x += Math.sign(p.mass - q.mass);
        const a = p.numerator * q.denominator, b = q.numerator * p.denominator;
        y += a < b ? -1 : a > b ? 1 : 0;
      }
      const hue = x || y ? (Math.atan2(y, x) / (2 * Math.PI) + 1) % 1 : null;
      return { mass: p.mass, hue };
    });
  }

  return { record, colors };
}

function pairs(count) {
  const n = BigInt(count);
  return n * (n - 1n) / 2n;
}

// Build only. The browser needs two numbers per group, not the whole
// matrix of within-group multiplicities.
import { collisionFrame } from './laplacian.js';
import { pairsOf, pairSlot } from './space.js';

// Project the excess share of each source prime onto the first two
// oriented nonconstant modes. The baseline is the full bank's share.
// Dividing each count by its row total keeps the direction invariant
// when the same population profile is represented at a different scale.
export function rootAxes(primes, links, counts) {
  if (links.length !== pairsOf(primes.length) || !counts.length)
    throw new RangeError('Invalid root incidence counts');
  const contacts = [], indices = new Map();
  let total = 0;
  for (const [i, [label, m]] of primes.entries()) {
    indices.set(label, i);
    total += m;
    for (let j = 0; j < i; j++) {
      const partner = primes[j][0], weight = pairsOf(links[pairSlot(i, j)]);
      if (weight) contacts.push({ label, partner, weight }, { label: partner, partner: label, weight });
    }
  }
  const { coordinates } = collisionFrame(contacts);
  if (coordinates.size !== primes.length) throw new RangeError('Incomplete root spectrum');
  const totals = new Float64Array(primes.length), seen = new Set();
  const axes = counts.map(row => {
    if (row.length !== primes.length) throw new RangeError('Invalid root incidence counts');
    const mass = row.reduce((a, b) => a + b, 0);
    if (!mass) throw new RangeError('Empty root incidence');
    let x = 0, y = 0;
    // Follow the eigensolver's intrinsic order for numerical summation.
    for (const [p, [u, v]] of coordinates) {
      const i = indices.get(p), n = row[i];
      if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('Invalid root incidence count');
      totals[i] += n;
      const excess = n / mass - primes[i][1] / total;
      x += excess * u;
      y += excess * v;
    }
    const norm = Math.hypot(x, y);
    if (!(norm > 1e-12)) throw new RangeError('Ambiguous spectral root angle');
    const axis = [x / norm, y / norm];
    const key = axis.map(Math.fround).join(',');
    if (seen.has(key)) throw new RangeError('Coincident spectral root directions');
    seen.add(key);
    return axis;
  });
  if (totals.some((n, i) => n !== primes[i][1])) throw new RangeError('Inconsistent root incidence counts');
  return axes;
}

export function encodeRootAxes(primes, links, counts) {
  const axes = rootAxes(primes, links, counts);
  const bytes = Buffer.alloc(16 * axes.length);
  for (const [i, [x, y]] of axes.entries()) {
    bytes.writeDoubleLE(x, 16 * i);
    bytes.writeDoubleLE(y, 16 * i + 8);
  }
  return bytes.toString('base64');
}

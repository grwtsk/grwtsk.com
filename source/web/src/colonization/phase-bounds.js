// Build only. Enclose log(p)/(2π) without relying on the platform's libm.
// All series terms are truncated toward zero in units of 2^-160.
// |t| <= 1/3, so the tail after 64 terms is < 2^-160 even for atanh.
const scale = 1n << 160n;
const ticks = 524288n;
function series(a, b, alternating) {
  let n = a, d = b, sum = 0n;
  for (let i = 1n; i <= 127n; i += 2n) {
    sum += n * scale / (i * d);
    n *= alternating ? -a * a : a * a;
    d *= b * b;
  }
  return sum;
}

const pi = 16n * series(1n, 5n, true) - 4n * series(1n, 239n, true);
const piError = 20n * 65n;

const log2 = 2n * series(1n, 3n, false);
export function phaseRate(p) {
  const k = BigInt(31 - Math.clz32(p)), m = 1n << k;
  const log = k * log2 + 2n * series(BigInt(p) - m, BigInt(p) + m, false);
  const logError = 2n * (k + 1n) * 65n;
  const lo = log * scale / (2n * (pi + piError));
  const hi = (log + logError) * scale / (2n * (pi - piError)) + 1n;
  return { lo, hi, rate: Number(lo) / Number(scale) };
}

// Resolve a potentially ambiguous row independently with integer bounds.
// A unique nearest point on each side is always in the closed arc.
// Reject an unresolved inequality rather than using prime order to break it.
export function resolveArc(height, bounds) {
  const h = BigInt(height * Number(ticks)), period = scale * ticks;
  const points = bounds.map(({ lo, hi }) => {
    const a = h * lo % period - period / 2n, b = a + h * (hi - lo);
    if (b >= period / 2n || (a <= 0n && b >= 0n)) throw new RangeError('Unresolved phase side');
    return a > 0n ? { side: 1, lo: a, hi: b } : { side: -1, lo: -b, hi: -a };
  });
  const nearest = [-1, 1].map(side => points.filter(p => p.side === side)
    .reduce((a, b) => !a || b.lo < a.lo ? b : a, null));
  if (nearest.includes(null)) return { oneSided: true, mask: points.map(() => true) };
  const [a, b] = nearest;
  const lo = a.lo > b.lo ? a.lo : b.lo, hi = a.hi > b.hi ? a.hi : b.hi;
  const mask = points.map(p => {
    if (p.hi <= lo) return true;
    if (p.lo > hi) return false;
    if (nearest.includes(p) && points.every(q => q === p || q.side !== p.side || q.lo > p.hi)) return true;
    throw new RangeError('Unresolved phase membership');
  });
  return { oneSided: false, mask };
}

// A nonzero side is a positive contribution to -cos, strictly before
// or after its maximum. At any uncertain boundary use integer intervals.
export function constructiveSide(height, bound) {
  const turns = height * bound.rate;
  const r = turns - Math.floor(turns) - 0.5;
  const d = Math.abs(r);
  const guard = 8 * Number.EPSILON * Math.max(1, turns);
  if (d > 0.25 + guard) return 0;
  if (d > guard && d < 0.25 - guard) return r < 0 ? -1 : 1;
  const h = BigInt(height * Number(ticks)), period = scale * ticks;
  const a = h * bound.lo % period - period / 2n;
  const b = a + h * (bound.hi - bound.lo);
  const quarter = period / 4n;
  if (b <= -quarter || (a >= quarter && b < 3n * quarter)) return 0;
  if (a > -quarter && b < 0n) return -1;
  if (a > 0n && b < quarter) return 1;
  throw new RangeError('Unresolved constructive phase boundary');
}

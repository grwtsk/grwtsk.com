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

// DLMF 25.10.3. The main sums are nested in height. Certify the
// largest n with 2π n² <= T directly against the exact packed height.
export function riemannSiegelLimit(height) {
  const h = height * Number(ticks);
  if (!Number.isSafeInteger(h) || h <= 0) throw new RangeError('Expected a positive packed height');
  const numerator = BigInt(h) * scale;
  const below = 2n * (pi - piError) * ticks;
  const above = 2n * (pi + piError) * ticks;
  let n = BigInt(Math.floor(Math.sqrt(height / (2 * Math.PI))));
  while (n * n * below > numerator) n--;
  while ((n + 1n) ** 2n * above <= numerator) n++;
  if (n * n * above > numerator || (n + 1n) ** 2n * below <= numerator)
    throw new RangeError('Unresolved Riemann–Siegel boundary');
  return Number(n);
}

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

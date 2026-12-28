// K₀ of finite-length ℤ-modules. A term [p, m] represents m copies of [𝔽_p].
// Keep coefficients exact across JSON, worker and stdio boundaries.
export function integer(n) {
  if (typeof n === 'bigint' || Number.isSafeInteger(n) ||
      (typeof n === 'string' && /^-?\d+$/.test(n))) return BigInt(n);
  throw new TypeError('Expected an exact integer');
}

export function isPrime(p) {
  if (!Number.isInteger(p) || p < 2 || p > 0xffff_ffff) return false;
  if (p % 2 === 0) return p === 2;
  for (let d = 3; d * d <= p; d += 2) if (p % d === 0) return false;
  return true;
}

export function* primesThrough(limit) {
  if (!Number.isInteger(limit) || limit < 0 || limit > 0xffff_ffff)
    throw new RangeError('Invalid closed-point bound');
  for (let p = 2; p <= limit; p++) if (isPrime(p)) yield p;
}

export function k0(terms) {
  const totals = new Map();
  for (const term of terms) {
    if (!Array.isArray(term) || term.length !== 2 || !isPrime(term[0]))
      throw new RangeError('Expected a prime label and its signed coefficient');
    const [p, n] = term;
    totals.set(p, (totals.get(p) ?? 0n) + integer(n));
  }
  return Object.freeze([...totals]
    .filter(([, n]) => n !== 0n)
    .sort(([p], [q]) => p - q)
    .map(([p, n]) => Object.freeze([p, String(n)])));
}

export function pointClass(points) {
  return k0(Array.from(points, p => [p, 1]));
}

export function add(...classes) {
  return k0(classes.flat());
}

export function subtract(a, b) {
  return k0([...a, ...b.map(([p, n]) => [p, -integer(n)])]);
}

export function support(value) {
  return Object.freeze(k0(value).map(([p]) => p));
}

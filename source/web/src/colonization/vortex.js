// PrimeCollisionFlow and VortexRoots in grwtsk/math. Arithmetic order fixes
// the orientation of H(p,q) H(q,r) H(r,p) and p is the leader of p < q < r.
// The accuracy target concerns the entire shadow, independently of the
// number of leaders the caller wants to display.
const turn = 2 * Math.PI;
const angularTolerance = 1e-4;
const cancellationThreshold = Math.sqrt(Number.EPSILON);

// Sum every increasing triangle with a quadratic sweep and a direct
// fallback for close heights. For a,b,c = log p, log q, log r, the real and imaginary
// numerators over 4(pqr)²(a²+b²)(a²+c²)(b²+c²) are respectively
//   (a+b)(c²+ab) + (b-a)²c    and    (b-a)(c-a)(c-b).
// Partial fractions in c leave just two suffix sums for each earlier p.
export function sumPrimeLoops(primes) {
  const n = primes.length, log = Float64Array.from(primes, Math.log);
  const weight = Float64Array.from(primes, p => 1 / (p * p));
  const f = new Float64Array(n), g = new Float64Array(n);
  const masses = new Float64Array(n);
  let real = 0;
  for (let j = n - 1; j > 0; j--) {
    const b = log[j], b2 = b * b;
    // f[i] = sum_{r>q} 1/(r²(a²+c²)), g[i] has an extra c in each term.
    for (let i = 0; i < j; i++) {
      const a = log[i], d = a * a + b2;
      const scale = weight[i] * weight[j] / (4 * d);
      const slope = (b - a) / (b + a);
      const u = a * f[i] + b * f[j], v = g[i] - g[j];
      real += scale * (u + slope * v);
      let im = slope * u - v;
      // Close log heights can cancel in the partial fractions. In that
      // case evaluate the positive, factored numerator directly.
      if (im < cancellationThreshold * u) {
        im = 0;
        for (let k = j + 1; k < n; k++) {
          const c = log[k];
          im += weight[k] * (b - a) * (c - a) * (c - b)
            / ((a * a + c * c) * (b2 + c * c));
        }
      }
      masses[i] += scale * im;
      f[i] += weight[j] / d;
      g[i] += b * weight[j] / d;
    }
  }
  // Sum from the smallest terms up. Remaining mass resolves angles near
  // the end of the turn without subtracting nearly equal numbers.
  const remaining = new Float64Array(n + 1);
  for (let i = n - 1; i >= 0; i--) remaining[i] = remaining[i + 1] + masses[i];
  return { real, imaginary: remaining[0], masses, remaining };
}

function section(limit) {
  // Sieve farther for the error estimate only. Above that sieve even
  // summing over all integers is bounded by the decreasing integral.
  const end = 32 * limit, composite = new Uint8Array(end + 1);
  const primes = [];
  let tail = 1 / (end * Math.log(end) ** 2);
  let singles = 0, pairs = 0;
  for (let p = 2; p <= end; p++) {
    if (composite[p]) continue;
    for (let i = p * p; i <= end; i += p) composite[i] = 1;
    if (p > limit) {
      tail += 1 / (p * Math.log(p)) ** 2;
    } else {
      primes.push(p);
      pairs += singles / (p * p);
      singles += 1 / (p * p);
    }
  }
  // Bound sum_{p<q} 1/(pq)² over ALL pairs using sum_{p>L} p⁻² ≤ 1/L.
  pairs += singles / limit + 0.5 / limit ** 2;
  const { real, imaginary, masses, remaining } = sumPrimeLoops(primes);
  const spin = imaginary / real;

  // Every omitted triple has r > limit. Its modulus is at most
  // 1/[4 log(2) (pqr)² c²]. For Im use (c-a)(c-b) ≤ c² and
  // (b-a)/(a²+b²) ≤ (√2-1)/(2a). Bounds are for series truncation.
  const re = pairs * tail / (4 * Math.LN2);
  const im = re * (Math.SQRT2 - 1) / 2;
  // Positivity bounds the ratio in [I/(R+re), (I+im)/R]. The phase
  // atan(spin) is 1-Lipschitz. Any normalized prefix moves by at most
  // im/I since the extra mass lies partly inside, partly outside it.
  const rate = Math.max(im, spin * re) / real;
  const bounds = { real: re, imaginary: im, spin: rate, angle: rate + turn * im / imaginary };
  return { primes, real, imaginary, spin, masses, remaining, bounds };
}

// Cache by numerical section so the same request always gives the same
// answer, even after a call that needed many more successor primes.
const sections = new Map();

function converged(largest) {
  for (let limit = 8; ; limit *= 2) {
    if (limit < largest) continue;
    if (!sections.has(limit)) sections.set(limit, section(limit));
    const result = sections.get(limit);
    if (result.primes.at(-3) >= largest && result.bounds.angle <= angularTolerance)
      return result;
  }
}

export function vortexRoots(leaders) {
  for (let i = 0; i < leaders.length; i++) {
    if (!Number.isSafeInteger(leaders[i]) || leaders[i] < 2 || (i && leaders[i] <= leaders[i - 1]))
      throw new RangeError('Expected strictly increasing primes');
  }
  // Extend through at least two successors of every requested leader.
  // The last two primes in a section have no complete triangles yet.
  const { primes, real, imaginary, spin, masses, remaining, bounds } = converged(leaders.at(-1) ?? 2);
  const norm = Math.hypot(real, imaginary), rx = real / norm, ry = imaginary / norm;
  const roots = [];
  let i = 0;
  for (const prime of leaders) {
    while (primes[i] < prime) i++;
    if (primes[i] !== prime) throw new RangeError('Expected prime leaders');
    const mass = masses[i], arc = turn * (mass / imaginary);
    const distance = turn * (remaining[i] / imaginary);
    const cos = i ? Math.cos(distance) : 1, sin = i ? Math.sin(distance) : 0;
    roots.push({ prime, x: rx * cos + ry * sin, y: ry * cos - rx * sin,
      mass, arc, remaining: distance });
  }
  return { real, imaginary, spin, primeCount: primes.length, lastPrime: primes.at(-1),
    bounds: { ...bounds }, roots };
}

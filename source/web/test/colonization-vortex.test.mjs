import assert from 'node:assert/strict';
import test from 'node:test';
import { sumPrimeLoops, vortexRoots } from '../src/colonization/vortex.js';

function primesThrough(max) {
  const primes = [];
  for (let n = 2; n <= max; n++) {
    let prime = true;
    for (const p of primes) {
      if (p * p > n) break;
      if (n % p === 0) { prime = false; break; }
    }
    if (prime) primes.push(n);
  }
  return primes;
}

function near(x, y, tolerance) {
  assert.ok(Math.abs(x - y) <= tolerance, `${x} differs from ${y} by more than ${tolerance}`);
}

// Independent direct complex arithmetic from the Hermitian matrix.
function H(p, q) {
  const a = Math.log(p), b = Math.log(q);
  const d = p * q * ((a + b) ** 2 + (a - b) ** 2);
  return [(a + b) / d, (b - a) / d];
}
function multiply([x, y], [u, v]) {
  return [x * u - y * v, x * v + y * u];
}

test('each leading-prime mass sums the oriented Hermitian products exactly once', () => {
  for (const end of [5, 13, 37, 89]) {
    const primes = primesThrough(end);
    const expected = primes.map(() => 0);
    let real = 0;
    for (const [i, p] of primes.entries())
      for (let j = i + 1; j < primes.length; j++)
        for (let k = j + 1; k < primes.length; k++) {
          const q = primes[j], r = primes[k];
          const [re, im] = multiply(multiply(H(p, q), H(q, r)), H(r, p));
          assert.ok(re > 0 && im > 0);
          real += re;
          expected[i] += im;
        }
    const section = sumPrimeLoops(primes);
    near(section.real, real, 1e-13 * real);
    near(section.imaginary, expected.reduce((a, b) => a + b), 1e-13 * section.imaginary);
    expected.forEach((mass, i) => near(section.masses[i], mass, 1e-9 * mass));
  }
});

test('finite sections agree with PrimeCollisionFlow verification in grwtsk/math', () => {
  const primes = primesThrough(8161);
  for (const [n, spin] of [[3, 0.0302676201], [24, 0.0454733931], [128, 0.0459929587],
    [512, 0.0460245097], [1024, 0.0460272927]]) {
    const { real, imaginary } = sumPrimeLoops(primes.slice(0, n));
    near(imaginary / real, spin, 5e-11);
  }
});

test('the starting ray, every consecutive gap and the unresolved tail share one circulation', () => {
  const leaders = primesThrough(997);
  const result = vortexRoots(leaders);
  const { real, imaginary, spin, roots } = result;
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
  assert.equal(spin, imaginary / real);
  assert.equal(roots[0].x, real / Math.hypot(real, imaginary));
  assert.equal(roots[0].y, imaginary / Math.hypot(real, imaginary));
  assert.deepEqual(roots.map(root => root.prime), leaders);
  assert.equal(new Set(roots.map(root => root.y)).size, leaders.length);
  for (const [i, { x, y, mass, arc, remaining }] of roots.entries()) {
    near(Math.hypot(x, y), 1, 5e-16);
    assert.ok(mass > 0 && remaining > arc);
    near(arc, 2 * Math.PI * mass / imaginary, 5e-16 * arc);
    if (i + 1 < roots.length) {
      const next = roots[i + 1];
      near(remaining, next.remaining + arc, 1e-15 * remaining);
      // The first gap is almost a full revolution. Its rounded angle
      // alone can contribute about 10⁻¹⁵ radians to this identity.
      near(next.x, x * Math.cos(arc) - y * Math.sin(arc), 2e-15);
      near(next.y, x * Math.sin(arc) + y * Math.cos(arc), 2e-15);
    }
  }
  // Even a single displayed leader keeps all the unshown masses.
  assert.deepEqual(vortexRoots([3, 997]), { ...result, roots: [roots[1], roots.at(-1)] });
  assert.deepEqual(vortexRoots([5]).roots, [roots[2]]);
});

test('the truncation bounds cover a larger section, including the starting phase', () => {
  const result = vortexRoots([2, 3, 5, 7, 11]);
  const { primeCount, lastPrime, bounds, roots } = result;
  assert.ok(bounds.angle > 0 && bounds.angle <= 1e-4);
  const primes = primesThrough(2 * lastPrime);
  assert.equal(primes[primeCount - 1], lastPrime);
  const { real, imaginary, remaining } = sumPrimeLoops(primes);
  assert.ok(real > result.real && imaginary > result.imaginary);
  near(real, result.real, bounds.real);
  near(imaginary, result.imaginary, bounds.imaginary);
  near(imaginary / real, result.spin, bounds.spin);
  for (const [i, root] of roots.entries()) {
    const angle = Math.atan2(imaginary, real) - 2 * Math.PI * remaining[i] / imaginary;
    near(Math.hypot(root.x - Math.cos(angle), root.y - Math.sin(angle)), 0, bounds.angle);
  }
});

test('root labels must be distinct increasing primes', () => {
  for (const labels of [[1], [2.5], [2, 4], [5, 2], [3, 3]])
    assert.throws(() => vortexRoots(labels), /prime/);
});

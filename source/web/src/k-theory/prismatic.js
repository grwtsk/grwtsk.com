import { k0 } from './k0.js';

// At Spec 𝔽_p over (ℤ_p, (p)), H⁰ is ℤ_p with identity Frobenius.
// Read the integer coefficient at finite precision, retaining its exact source.
export function prismaticCoordinates(value, depth = 2) {
  if (!Number.isInteger(depth) || depth < 1 || depth > 64)
    throw new RangeError('Depth must be an integer from 1 to 64');
  return Object.freeze(k0(value).map(([p, coefficient]) => {
    const prime = BigInt(p);
    const modulus = prime ** BigInt(depth);
    const residue = ((BigInt(coefficient) % modulus) + modulus) % modulus;
    // Largest i ≤ depth with φ(x) in p^i. Zero gives a lower bound.
    let order = 0;
    for (let x = residue; order < depth && x % prime === 0n; x /= prime) order++;
    return Object.freeze({ p, depth, residue: String(residue), nygaardOrder: order });
  }));
}

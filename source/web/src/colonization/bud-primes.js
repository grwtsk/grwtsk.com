// The first twelve prime bases suffice throughout the safe integer range.
// Sorenson and Webster, Theorem 1.1, https://arxiv.org/abs/1509.00864
// The full-bank test separately checks every successor by trial division.
const bases = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37];

function prime(n) {
  for (const p of bases) if (n % p === 0) return n === p;
  const modulus = BigInt(n), last = modulus - 1n;
  let odd = last, s = 0;
  while (!(odd & 1n)) {
    odd >>= 1n;
    s++;
  }
  return bases.every(base => {
    let a = BigInt(base), x = 1n;
    for (let e = odd; e; e >>= 1n) {
      if (e & 1n) x = x * a % modulus;
      a = a * a % modulus;
    }
    if (x === 1n || x === last) return true;
    for (let j = 1; j < s; j++) {
      x = x * x % modulus;
      if (x === last) return true;
    }
    return false;
  });
}

function successor(count) {
  for (let p = Math.max(2, count + 1); Number.isSafeInteger(p); p++)
    if (prime(p)) return p;
  throw new RangeError('Bud prime exceeds the exact integer range');
}

// The only inputs to an identity are the parent relation and the multiset
// of split-pair counts at both ends of each traversed contact.
// Single-source trees can have identical source counts but distinct partner counts.
// A repeated vote on a later edge contributes again. Node indices are local keys.
export function budIdentities({ nodes, votes }) {
  const parents = new Set(nodes.map(n => n.parent));
  const totals = new Map();
  function history(i) {
    if (totals.has(i)) return totals.get(i);
    const { parent } = nodes[i];
    if (parent < 0) return 0;
    if (!votes[i]?.length) throw new RangeError('Missing collision votes');
    let count = history(parent);
    for (const { splitPairs, reverseSplitPairs } of votes[i]) {
      if (!Number.isSafeInteger(splitPairs) || splitPairs < 0 ||
          !Number.isSafeInteger(reverseSplitPairs) || reverseSplitPairs < 0)
        throw new RangeError('Invalid split-pair count');
      count += splitPairs + reverseSplitPairs;
    }
    if (!Number.isSafeInteger(count)) throw new RangeError('Inexact bud history');
    totals.set(i, count);
    return count;
  }

  const buds = new Map(), assigned = new Set();
  for (const [i, { parent }] of nodes.entries()) {
    if (parent < 0 || parents.has(i)) continue;
    const count = history(i);
    const prime = successor(count);
    if (assigned.has(prime)) throw new RangeError('Ambiguous bud prime ' + prime);
    assigned.add(prime);
    buds.set(i, { count, prime });
  }
  return buds;
}

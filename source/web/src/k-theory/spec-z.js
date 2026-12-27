import { integer, k0, pointClass, support } from './k0.js';

// Keep a symbolic defining integer even when the product exceeds 53 bits.
export function supportGenerator(value) {
  return support(value).reduce((n, p) => n * BigInt(p), 1n);
}

// Restrict the actual Zariski topology to the generic point and supplied
// closed points. Zero denotes (0), never a torsion generator or an idle slot.
export function specZ(labels) {
  const basis = pointClass(new Set(labels));
  const closedPoints = Object.freeze(basis.map(([p]) => p));
  const points = Object.freeze([0, ...closedPoints]);
  const universe = new Set(points);

  function closure(subset) {
    const members = new Set(subset);
    for (const p of members) if (!universe.has(p)) throw new RangeError('Point outside window');
    return members.has(0) ? points : Object.freeze(closedPoints.filter(p => members.has(p)));
  }

  function zeroLocus(generator) {
    const n = integer(generator);
    return n === 0n ? points : Object.freeze(closedPoints.filter(p => n % BigInt(p) === 0n));
  }

  function principalOpen(generator) {
    const n = integer(generator);
    return n === 0n ? Object.freeze([]) :
      Object.freeze(points.filter(p => p === 0 || n % BigInt(p) !== 0n));
  }

  // Extension by zero outside the chosen open is explicit in the sparse basis.
  function restrict(value, generator) {
    const open = new Set(principalOpen(generator));
    const terms = k0(value);
    for (const [p] of terms) if (!universe.has(p)) throw new RangeError('Class outside window');
    return Object.freeze(terms.filter(([p]) => open.has(p)));
  }

  function glue(sections) {
    const known = new Map();
    for (const { generator, value } of sections) {
      const open = new Set(principalOpen(generator));
      const local = new Map(k0(value));
      for (const p of local.keys()) if (!open.has(p)) throw new RangeError('Class outside open');
      for (const p of open) {
        // An absent term on a covered point means zero, not missing information.
        const n = local.get(p) ?? '0';
        if (known.has(p) && known.get(p) !== n) throw new Error('Conflicting sections on overlap');
        known.set(p, n);
      }
    }
    if (known.size !== points.length) throw new Error('Incomplete open cover');
    known.delete(0);
    return k0(known);
  }

  return Object.freeze({ basis, closedPoints, points, closure, zeroLocus, principalOpen, restrict, glue });
}

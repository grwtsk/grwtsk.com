/**
 * Project V(n) or its principal open D(n) onto a supplied finite window
 * of closed points (p) in Spec ℤ. The caller supplies the labels p, never
 * the generic point (0). The full closed-point space is cofinite.
 * @param {number} n
 * @param {Iterable<number>} points
 * @param {boolean} vanishing
 */
function selectPoints(n, points, vanishing) {
  if (!Number.isSafeInteger(n)) throw new RangeError('Expected an integer in the safe range');
  const selected = new Set();
  for (const p of points) {
    if (!Number.isSafeInteger(p) || p < 2) throw new RangeError('Invalid closed-point label');
    if ((n % p === 0) === vanishing) selected.add(p);
  }
  return [...selected];
}

/** @param {number} n @param {Iterable<number>} points */
export function zeroLocus(n, points) {
  return selectPoints(n, points, true);
}

/** @param {number} n @param {Iterable<number>} points */
export function principalOpen(n, points) {
  return selectPoints(n, points, false);
}

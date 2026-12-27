import { pointClass, primesThrough } from './k0.js';
import { specZ } from './spec-z.js';

// Geometry and sound share the same finite arithmetic window. Its labels
// never enter the spectral predictor. Retain only the most recent window.
export function createIncidence(affine) {
  let bound, space, active;
  function windowAt(end) {
    const next = Math.floor(Math.sqrt(end));
    if (bound !== next) {
      space = specZ(primesThrough(next));
      bound = next;
    }
    return space;
  }

  function fiber(generator, end) {
    const { points, closedPoints } = windowAt(end);
    if (active?.points === points && active.generator === generator) return active;
    const closed = Object.freeze(affine.zeroLocus(generator, points));
    const open = Object.freeze(affine.principalOpen(generator, points));
    const value = pointClass(closed.filter(p => p !== 0));
    active = Object.freeze({ generator, points, closedPoints, closed, open, value });
    return active;
  }

  function edges(x, labels) {
    return affine.zeroLocus(x, labels).filter(p => x > p);
  }

  return { windowAt, fiber, edges, current: () => active };
}

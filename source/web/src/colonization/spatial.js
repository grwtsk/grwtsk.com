import { budIdentities } from './bud-primes.js';
import { junctions } from './curves.js';
import { collisionFrame } from './laplacian.js';
import { jointedCurves } from './trace.js';

// Each accepted step has one vote-weighted gradient. Average the steps
// along the entire ancestry so a populous fork cannot drown out its tip.
// All nonroot positions from the reference growth calculation are discarded.
export function budPositions({ nodes, votes }, buds, coordinates) {
  const paths = new Map();
  const origin = { depth: 0, sum: [0, 0, 0] };
  function path(i) {
    if (paths.has(i)) return paths.get(i);
    const { parent } = nodes[i];
    if (parent < 0) return origin;
    const prev = path(parent);
    const delta = [0, 0, 0];
    let mass = 0;
    for (const { label, partner, splitPairs } of votes[i]) {
      const p = coordinates.get(label), q = coordinates.get(partner);
      for (let k = 0; k < 3; k++) delta[k] += splitPairs * (p[k] - q[k]);
      mass += splitPairs;
    }
    if (!(mass > 0)) throw new RangeError('Empty spectral step');
    const step = { depth: prev.depth + 1, sum: prev.sum.map((x, k) => x + delta[k] / mass) };
    paths.set(i, step);
    return step;
  }
  const points = new Map(), center = [0, 0, 0];
  for (const i of buds.keys()) {
    const { depth, sum } = path(i);
    const v = sum.map(x => x / depth);
    points.set(i, v);
    for (let k = 0; k < 3; k++) center[k] += v[k] / buds.size;
  }
  // One isotropic scale, followed by an injective radial map.
  let variance = 0;
  for (const v of points.values()) for (let k = 0; k < 3; k++) {
    v[k] -= center[k];
    variance += v[k] ** 2 / buds.size;
  }
  if (!(variance > 0)) throw new RangeError('Collapsed collision geometry');
  for (const v of points.values()) {
    const length = Math.sqrt(variance + v[0] ** 2 + v[1] ** 2 + v[2] ** 2);
    for (let k = 0; k < 3; k++) v[k] /= length;
  }
  return points;
}

export function spatialTrace(history) {
  const { roots } = history;
  const buds = budIdentities(history);
  const { coordinates, ...laplacian } = collisionFrame(history.targets);
  const points = budPositions(history, buds, coordinates);
  const xyz = new Float64Array(3 * history.nodes.length), positions = new Map();
  for (let i = 0; i < roots; i++) xyz.set(history.nodes[i].position, 3 * i);
  for (const [i, point] of points) {
    xyz.set(point, 3 * i);
    positions.set(buds.get(i).prime, point);
  }
  junctions(history)(xyz);
  const nodes = history.nodes.map((node, i) => ({
    ...node, position: Array.from(xyz.subarray(3 * i, 3 * i + 3)),
  }));
  return { ...history, nodes, buds, positions, laplacian, limbs: jointedCurves(nodes, roots) };
}

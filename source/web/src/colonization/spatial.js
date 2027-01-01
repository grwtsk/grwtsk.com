import { budIdentities } from './bud-primes.js';
import { junctions } from './curves.js';
import { collisionFrame } from './laplacian.js';
import { jointedCurves } from './trace.js';

// Resolve contacts in the original growth coordinates, before the harmonic
// embedding moves the joints. A target can be captured by a sibling of the
// branch it voted for. Search the whole generation in its own lineage.
export function collisionBridges({ nodes, roots, targets }) {
  const generations = Array.from({ length: roots }, () => []);
  const lineage = new Uint32Array(nodes.length);
  for (const [i, { parent, birth }] of nodes.entries()) {
    const root = lineage[i] = parent < 0 ? i : lineage[parent];
    (generations[root][birth] ??= []).push(i);
  }
  function capture({ eligible, death, position: [x, y, z] }) {
    const hits = [];
    let best = Infinity;
    for (const i of generations[eligible[0]][death] ?? []) {
      const [u, v, w] = nodes[i].position;
      const d = Math.hypot(u - x, v - y, w - z);
      if (d < best) { best = d; hits.length = 0; }
      if (d === best) hits.push(i);
    }
    if (!hits.length) throw new RangeError('Missing collision capture');
    return hits;
  }

  // Targets arrive in capture order. The second direction completes the
  // pair. An exact tie shares the weight instead of using a node index.
  const pending = new Map(), bridges = [];
  for (const t of targets) {
    const reverse = t.partner + '/' + t.label;
    const other = pending.get(reverse);
    if (!other) {
      pending.set(t.label + '/' + t.partner, t);
      continue;
    }
    pending.delete(reverse);
    const left = capture(other), right = capture(t);
    const weight = t.weight / (left.length * right.length);
    const birth = Math.max(other.death, t.death);
    const field = other.field ?? t.field;
    for (const a of left) for (const b of right)
      bridges.push({ a, b, weight, birth, ...(field && { field }) });
  }
  if (pending.size) throw new RangeError('Missing reciprocal collision');
  return bridges.sort((a, b) => a.birth - b.birth);
}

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
  const bridges = collisionBridges(history);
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
  return { ...history, nodes, buds, positions, laplacian, bridges, quantizedMass: true,
    limbs: jointedCurves(nodes, roots) };
}

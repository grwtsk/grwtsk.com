import { k0 } from '../k-theory/k0.js';
import { selectState } from '../k-theory/selection.js';
import { decodePrefix } from '../domain/spectral-prefix.js';

export function prefixState(bytes) {
  const frames = decodePrefix(bytes).map(height => [height]);
  return selectState({ frames, limit: 97, count: 5, precision: 15 });
}

// Radical inverse in base b. Three coprime bases give a deterministic
// equal-volume sampling of the ball without a planted skeleton.
function inverse(i, b) {
  let x = 0, place = 1 / b;
  while (i) {
    x += (i % b) * place;
    place /= b;
    i = Math.floor(i / b);
  }
  return x;
}

export function treeField(state, { samples = 3800 } = {}) {
  if (!Number.isInteger(samples) || samples < 1 || samples > 50000)
    throw new RangeError('Invalid sample budget');
  const terms = k0(state.total);
  if (!terms.length || terms.some(([, n]) => BigInt(n) < 0n))
    throw new RangeError('Expected a nonempty effective class');
  const contributions = new Map();
  for (const [root, { weights }] of state.frames.entries()) {
    for (const { p, weight } of weights) {
      if (typeof weight !== 'string' || !weight.trim() || !(Math.abs(Number(weight)) <= 1)) throw new RangeError('Invalid observation');
      const stats = contributions.get(p) ?? { sum: 0, eligible: [] };
      if (stats.eligible.at(-1) === root) throw new RangeError('Duplicate point in a frame');
      stats.sum += Number(weight);
      stats.eligible.push(root);
      contributions.set(p, stats);
    }
  }
  const attractors = [];
  const mass = terms.reduce((s, [, n]) => s + BigInt(n), 0n);
  const ratio = n => Number((n << 53n) / mass) / 2 ** 53;
  let cumulative = 0n, collisions = 0;
  for (const [p, n] of terms) {
    const stats = contributions.get(p);
    if (!stats) throw new RangeError('Missing point observation');
    // Sample quotas use integer division, while the angular boundaries
    // depend on class mass alone, independent of the sampling budget.
    const angleStart = ratio(cumulative), span = ratio(BigInt(n));
    cumulative += BigInt(n);
    const phase = angleStart + span / 2;
    const end = Number((BigInt(samples) * cumulative) / mass);
    const start = attractors.length;
    // Each shared prime induces a clique of distinct source frames.
    // A root contributes its base vote and one per incident pair.
    const { eligible } = stats;
    const m = eligible.length;
    collisions += m * (m - 1) / 2;
    const weight = m * (1 + stats.sum / m);
    if (weight <= 0) throw new RangeError('A target needs a positive weight');
    for (let j = 1; j <= end - start; j++) {
      const r = Math.cbrt(inverse(start + j, 2));
      const y = 2 * inverse(start + j, 3) - 1;
      const angle = 2 * Math.PI * (angleStart + span * inverse(j, 5));
      const h = r * Math.sqrt(1 - y * y);
      attractors.push({ position: [h * Math.cos(angle), r * y, h * Math.sin(angle)], weight, label: p, eligible, phase });
    }
  }
  // The active state has one ordinate per frame. For general observations
  // without heights the frame index supplies the source coordinate.
  const heights = state.frames.map(({ heights }, i) => Number(heights?.[0] ?? i));
  const first = Math.min(...heights), range = Math.max(...heights) - first;
  const roots = heights.map(h => [0, -1 + 0.25 * (h - first) / (range || 1), 0]);
  return { attractors, roots, heights, collisions, influence: 0.3, kill: 0.05, step: 0.032,
    maxSteps: 160, maxNodes: 12000 };
}

import { createColony } from './model.js';

// Preserve generations and target consumption independently of the frame rate.
// Every wire corresponds to one recorded parent-child pair.
export function growthTrace(field) {
  const eligibility = new Map();
  function snapshot(indices) {
    if (!indices) return indices;
    if (!eligibility.has(indices)) eligibility.set(indices, Object.freeze(indices.slice()));
    return eligibility.get(indices);
  }
  const targets = field.attractors.map(({ position, label, eligible, weight = 1, color, partner }) => ({
    ...(partner === undefined ? {} : { partner }),
    position: [...position], label, eligible: snapshot(eligible), weight,
    color: color?.slice(), death: Infinity,
  }));
  const votes = [];
  const colony = createColony({
    ...field,
    onGrowth(child, indices) {
      // Resolve indices in input order before sorting targets by death.
      // A target can legitimately vote for several successive generations.
      votes[child] = indices.map(i => targets[i]);
      field.onGrowth?.(child, indices);
    },
  });
  for (let i = 0; i < colony.nodes.length; i++) votes.push([]);
  function recordCaptures() {
    for (let i = 0; i < targets.length; i++) {
      if (!colony.active[i] && targets[i].death === Infinity) targets[i].death = colony.iteration;
    }
  }
  recordCaptures();
  while (!colony.done) {
    colony.advance();
    recordCaptures();
  }
  const { nodes, reason, remaining, iteration } = colony;
  const limbs = [];
  let roots = 0;
  for (const { position, parent, birth } of nodes) {
    if (parent < 0) roots++;
    else limbs.push({ start: nodes[parent].position, end: position, birth });
  }
  targets.sort((a, b) => a.death - b.death);
  return { nodes, roots, limbs, targets, votes, iteration, remaining, reason,
    colorRange: field.colorRange?.map(pair => pair.slice()),
    weightUnit: field.weightUnit ?? 1, duration: nodes.at(-1).birth };
}

// Both renderers share the same cut through the trace. Roots start at zero.
// An edge is partially drawn for precisely one generation.
export function visibleAt(trace, time) {
  function upper(items, key, bound) {
    let lo = 0, hi = items.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (items[mid][key] <= bound) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  const t = Math.min(trace.duration, Math.max(0, time));
  // Ease only the ends of each step. The moving vertex stays on the
  // segment and reaches each recorded endpoint with zero velocity.
  const u = t - Math.floor(t);
  const ramp = 0.1;
  const ease = v => v * v / (2 * ramp * (1 - ramp));
  const growth = u < ramp ? ease(u) : u > 1 - ramp ? 1 - ease(1 - u) : (u - ramp / 2) / (1 - ramp);
  return {
    time: t,
    complete: upper(trace.limbs, 'birth', t),
    edges: upper(trace.limbs, 'birth', Math.ceil(t)),
    growth,
    consumed: upper(trace.targets, 'death', t),
  };
}

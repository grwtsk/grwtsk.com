import { createColony } from './model.js';

// The ratio at depth d is F_(d+1) / F_(d+2). Advancing by 1/(1+r)
// gives 1, 1/2, 2/3, 3/5, ... without storing growing integers.
// One vector at a joint supplies both adjacent cubic handles, including
// every outgoing handle at a fork. This makes their derivatives agree.
export function jointedCurves(nodes, roots, step, spherical) {
  // On the harmonic embedding spans vary. Keep both controls within the
  // ball and shorter than half the shortest chord incident to the joint.
  let spans;
  if (step === undefined) {
    spans = Float64Array.from(nodes, n => 1 - Math.hypot(...n.position));
    for (let i = roots; i < nodes.length; i++) {
      const { parent, position } = nodes[i];
      const length = Math.hypot(...position.map((x, k) => x - nodes[parent].position[k]));
      spans[i] = Math.min(spans[i], length);
      spans[parent] = Math.min(spans[parent], length);
    }
  }
  const ratios = new Float64Array(nodes.length);
  const handles = new Array(nodes.length);
  const limbs = [];
  for (let i = 0; i < roots; i++) {
    ratios[i] = 1;
    const point = nodes[i].position;
    const norm = Math.hypot(...point);
    if (spherical && norm) handles[i] = point.map(x => -x * step / (2 * norm));
  }
  for (let i = roots; i < nodes.length; i++) {
    const { parent, position: end, birth } = nodes[i];
    const start = nodes[parent].position;
    const chord = end.map((x, j) => x - start[j]);
    const incoming = handles[parent] ?? chord.map(x => x / 2);
    ratios[i] = 1 / (1 + ratios[parent]);
    // Bisect the inherited tangent and the new collision-directed step.
    // In an exact reversal use the new chord, avoiding a zero derivative.
    const span = spans ? spans[i] : step;
    const chordLength = spans ? Math.hypot(...chord) : step;
    const scale = spans && chordLength / (Math.hypot(...incoming) || 1);
    const sum = spans
      ? chord.map((x, j) => x + incoming[j] * scale)
      : chord.map((x, j) => x + 2 * incoming[j] / ratios[parent]);
    const length = Math.hypot(...sum);
    const outgoing = length > chordLength * 1e-12
      ? sum.map(x => x * span * ratios[i] / (2 * length))
      : chord.map(x => x * span * ratios[i] / (2 * (chordLength || 1)));
    handles[i] = outgoing;
    limbs.push({
      start, end, birth,
      control1: start.map((x, j) => x + incoming[j]),
      control2: end.map((x, j) => x - outgoing[j]),
    });
  }
  return limbs;
}

// Preserve generations and target consumption independently of the frame rate.
// Every wire corresponds to one recorded parent-child pair.
export function growthTrace(field) {
  const eligibility = new Map();
  function snapshot(indices) {
    if (!indices) return indices;
    if (!eligibility.has(indices)) eligibility.set(indices, Object.freeze(indices.slice()));
    return eligibility.get(indices);
  }
  const targets = field.attractors.map(({ position, label, eligible, weight = 1, color, partner,
    splitPairs, reverseSplitPairs, field: wave }) => ({
    ...(wave && { field: wave }),
    ...(splitPairs === undefined ? {} : { splitPairs, reverseSplitPairs }),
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
  const roots = field.roots?.length ?? 1;
  const step = field.step ?? 0.03 * (field.influence ?? 1);
  const limbs = jointedCurves(nodes, roots, step, field.spherical);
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
  // Ease the Bézier parameter at each end, keeping the collision clock.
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

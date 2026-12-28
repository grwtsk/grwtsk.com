// Fixed-width cells in three dimensions. A ball of radius at most the cell
// width intersects only the containing cell and its 26 neighbours.
function grid(width) {
  const cells = new Map();
  const cell = x => Math.floor(x / width);

  function insert([x, y, z], index) {
    const a = cell(x), b = cell(y), c = cell(z);
    if (!cells.has(a)) cells.set(a, new Map());
    const rows = cells.get(a);
    if (!rows.has(b)) rows.set(b, new Map());
    const layers = rows.get(b);
    if (!layers.has(c)) layers.set(c, []);
    layers.get(c).push(index);
  }

  function visit([x, y, z], callback) {
    const a = cell(x), b = cell(y), c = cell(z);
    for (let i = -1; i <= 1; i++) {
      const rows = cells.get(a + i);
      if (!rows) continue;
      for (let j = -1; j <= 1; j++) {
        const layers = rows.get(b + j);
        if (!layers) continue;
        for (let k = -1; k <= 1; k++) {
          const bucket = layers.get(c + k);
          if (bucket) for (const index of bucket) if (callback(index)) return true;
        }
      }
    }
    return false;
  }

  return { insert, visit };
}

// A large shared field would scan every contact for every new joint.
// Each fixed bucket keeps an upper bound on its current capture or
// improvement radius. Existing nearest distances can only shrink.
function contactBuckets(width) {
  const bins = new Map();
  function insert([x, y, z], index) {
    const key = [x, y, z].map(v => Math.floor(v / width)).join('/');
    let b = bins.get(key);
    if (!b) {
      b = { x, y, z, highX: x, highY: y, highZ: z, limit: Infinity, indices: [] };
      bins.set(key, b);
    }
    b.x = Math.min(b.x, x);
    b.y = Math.min(b.y, y);
    b.z = Math.min(b.z, z);
    b.highX = Math.max(b.highX, x);
    b.highY = Math.max(b.highY, y);
    b.highZ = Math.max(b.highZ, z);
    b.indices.push(index);
  }
  function visit([x, y, z], consider) {
    for (const b of bins.values()) {
      const dx = Math.max(0, b.x - x, x - b.highX);
      const dy = Math.max(0, b.y - y, y - b.highY);
      const dz = Math.max(0, b.z - z, z - b.highZ);
      if (dx * dx + dy * dy + dz * dz > b.limit) continue;
      for (const i of b.indices) consider(i);
    }
  }
  function tighten(active, bounds) {
    for (const b of bins.values()) {
      let limit = -1;
      for (const i of b.indices) if (active[i]) limit = Math.max(limit, bounds[i]);
      b.limit = limit;
    }
  }
  return { insert, visit, tighten };
}

function vector(value) {
  if (!Array.isArray(value) || value.length !== 3 || !Array.from(value).every(Number.isFinite))
    throw new TypeError('Expected three finite coordinates');
  return Object.freeze([...value]);
}

function eligibleRoots(indices, count) {
  if (indices === undefined) return null;
  if (!Array.isArray(indices)) throw new TypeError('Expected an array of eligible roots');
  const roots = new Set();
  for (const index of indices) {
    if (!Number.isInteger(index) || index < 0 || index >= count)
      throw new RangeError('Invalid eligible root index');
    roots.add(index);
  }
  return roots;
}

/**
 * Grow a forest in synchronous generations. Roots have birth 0. All nodes
 * remain eligible for branching. An attractor's optional eligible array
 * restricts ownership and capture to descendants of those zero-based roots.
 * Omission permits all roots, [] permits none. The optional onGrowth
 * callback receives each accepted child index and the original indices of
 * all targets that voted for it at the start of that generation.
 * With splitOnStall, a generation with no accepted mean steps can fork
 * along the individual voter directions. Each vote belongs to one ray.
 * With splitRootByLabel, the first step from a shared origin is voted
 * separately for each source label. All later nodes pool their votes.
 * With independentRoots, a nearby branch of a disjoint lineage cannot
 * block an otherwise valid step. Roots themselves must remain distinct.
 * Treat nodes and active as read-only views.
 * advance() returns the number of new nodes, including the final generation.
 */
export function createColony({
  attractors, roots = [[0, 0, 0]], influence = 1, kill = 0.04 * influence,
  step = 0.03 * influence, maxNodes = 16_384, maxSteps = 512,
  inertia = 0, bias = [0, 0, 0], onGrowth, splitOnStall = false, splitRootByLabel = false,
  independentRoots = false,
}) {
  if (!Array.isArray(attractors) || !Array.isArray(roots) || !roots.length)
    throw new TypeError('Expected attractors and at least one root');
  if (![influence, kill, step].every(Number.isFinite) ||
      influence <= 0 || step <= 0 || kill < 0 || kill > influence)
    throw new RangeError('Expected positive step and influence with 0 ≤ kill ≤ influence');
  if (!Number.isSafeInteger(maxNodes) || maxNodes < roots.length || maxNodes > 0x7fff_ffff ||
      !Number.isSafeInteger(maxSteps) || maxSteps < 0)
    throw new RangeError('Invalid node or generation budget');
  if (onGrowth !== undefined && typeof onGrowth !== 'function')
    throw new TypeError('Expected an onGrowth function');
  if (typeof splitOnStall !== 'boolean') throw new TypeError('Expected a boolean splitOnStall');
  if (typeof splitRootByLabel !== 'boolean') throw new TypeError('Expected a boolean splitRootByLabel');
  const drift = vector(bias);
  if (!Number.isFinite(inertia) || inertia < 0 || !Number.isFinite(inertia + Math.hypot(...drift)))
    throw new RangeError('Invalid inertia or bias');

  // Dense fields share spatial bounds across lineages. A byte per root
  // gives constant-time eligibility checks for a whole list of targets.
  // Retain direct scans for sparse lists to bound storage by list size.
  const dense = splitOnStall && attractors.length >= 1024;
  const masks = new Array(attractors.length);
  const fields = new Array(roots.length);
  const groups = new Map();
  let shared;
  // The coincidence test uses a much smaller radius than a growth step.
  // Subdivide step-sized cells to keep dense roots out of most queries.
  const occupied = grid(step / 16 || step);
  // Keep the coordinates contiguous for the repeated nearest-node tests.
  const xyz = new Float64Array(3 * attractors.length);
  const points = Array.from(attractors, (point, i) => {
    const position = vector(point.position);
    xyz.set(position, 3 * i);
    const weight = point.weight === undefined ? 1 : point.weight;
    if (!Number.isFinite(weight) || weight <= 0) throw new RangeError('Expected a positive weight');
    let group = groups.get(point.eligible);
    if (!group) {
      const eligible = eligibleRoots(point.eligible, roots.length);
      if (!eligible || eligible.size === roots.length) {
        group = {};
      } else if (dense && eligible.size * 8 >= roots.length) {
        const mask = new Uint8Array(roots.length);
        for (const root of eligible) mask[root] = 1;
        group = { mask };
      } else {
        group = { indices: [] };
        for (const root of eligible) (fields[root] ??= []).push(group.indices);
      }
      groups.set(point.eligible, group);
    }
    if (group.indices) group.indices.push(i);
    else {
      shared ??= dense || splitRootByLabel ? contactBuckets(influence / 8) : grid(influence);
      shared.insert(position, i);
      masks[i] = group.mask;
    }
    return { position, weight, label: point.label };
  });
  const nodes = [];
  const ancestry = [];
  const active = new Uint8Array(points.length).fill(1);
  const owner = new Int32Array(points.length).fill(-1);
  const nearest = new Float64Array(points.length).fill(influence);
  // A loose outer bound rejects distant candidates before Math.hypot.
  // Leave room for rounding in the products and sums, even at subnormal
  // scales. Only the original distance test decides capture and ties.
  const outerSquare = r => r * r * (1 + 16 * Number.EPSILON) + 4 * Number.MIN_VALUE;
  const bounds = new Float64Array(points.length).fill(outerSquare(influence));
  let iteration = 0, remaining = points.length;

  // Positions never move. Only a newly inserted node can improve the nearest
  // distance. Processing in index order makes the earliest node win ties.
  function insert(position, parent) {
    const index = nodes.length;
    // Roots are inserted in input order before the first growth step.
    const root = parent < 0 ? index : ancestry[parent];
    ancestry.push(root);
    nodes.push(Object.freeze({ position, parent, birth: iteration }));
    occupied.insert(position, index);
    const [x, y, z] = position;
    function consider(i) {
      if (!active[i]) return;
      const offset = 3 * i;
      const dx = xyz[offset] - x, dy = xyz[offset + 1] - y, dz = xyz[offset + 2] - z;
      if (dx * dx + dy * dy + dz * dz > bounds[i]) return;
      if (masks[i] && !masks[i][root]) return;
      const limit = nearest[i];
      const distance = Math.hypot(dx, dy, dz);
      if (distance <= kill) {
        active[i] = 0;
        remaining--;
      } else if (distance < limit || (owner[i] === -1 && distance <= limit)) {
        owner[i] = index;
        nearest[i] = distance;
        bounds[i] = outerSquare(distance);
      }
    }
    shared?.visit(position, consider);
    if (fields[root]) for (const field of fields[root]) {
      for (let k = 0; k < field.length; k++) consider(field[k]);
    }
  }

  function overlaps([x, y, z], tolerance, lineage) {
    return occupied.visit([x, y, z], i => {
      if (independentRoots && lineage !== undefined && ancestry[i] !== lineage) return;
      const p = nodes[i].position;
      const dx = x - p[0];
      if (Math.abs(dx) > tolerance) return false;
      if (Math.abs(y - p[1]) > tolerance) return false;
      return Math.hypot(dx, y - p[1], z - p[2]) <= tolerance;
    });
  }

  for (const root of roots) {
    const position = vector(root);
    if (overlaps(position, 0)) throw new RangeError('Coincident roots');
    insert(position, -1);
  }

  function limitReason() {
    if (!remaining) return 'exhausted';
    if (nodes.length >= maxNodes) return 'maxNodes';
    if (iteration >= maxSteps) return 'maxSteps';
    return null;
  }
  let reason = limitReason();

  function accept(parent, child, voters) {
    const origin = nodes[parent].position;
    const length = Math.hypot(...child.map((x, j) => x - origin[j]));
    if (!Number.isFinite(length) || Math.abs(length - step) > step * 1e-7 ||
        overlaps(child, step * 1e-7, ancestry[parent])) return;
    insert(Object.freeze(child), parent);
    onGrowth?.(nodes.length - 1, voters);
  }

  // Resolve a blocked mean using only its original voters. All assignments
  // are from the same snapshot, even when a sibling captures a voter.
  function split(parent, voters) {
    if (voters.length < 2) return;
    const origin = nodes[parent].position;
    const rays = [];
    for (const i of voters) {
      const delta = points[i].position.map((x, j) => x - origin[j]);
      const distance = Math.hypot(...delta);
      // A direct step must strictly shorten the distance to its own target.
      if (distance <= step / 2) continue;
      const child = origin.map((x, j) => x + step * (delta[j] / distance));
      const ray = rays.find(({ position: p }) =>
        Math.hypot(p[0] - child[0], p[1] - child[1], p[2] - child[2]) <= step * 1e-7);
      if (ray) ray.voters.push(i);
      else rays.push({ position: child, voters: [i] });
    }
    for (const ray of rays) {
      if (nodes.length >= maxNodes) break;
      accept(parent, ray.position, ray.voters);
    }
  }

  function advance() {
    if (reason) return 0;
    iteration++;
    shared?.tighten?.(active, bounds);
    const sums = new Map(), launches = new Map();
    for (let i = 0; i < points.length; i++) {
      const parent = owner[i];
      if (!active[i] || parent < 0) continue;
      // Coincident zero sources share one physical origin. At that node
      // each prime can launch its own collision-weighted growth direction.
      let key = parent;
      if (splitRootByLabel && nodes[parent].parent < 0) {
        if (!launches.has(parent)) launches.set(parent, new Map());
        const labels = launches.get(parent);
        if (!labels.has(points[i].label)) labels.set(points[i].label, -i - 1);
        key = labels.get(points[i].label);
      }
      if (!sums.has(key)) sums.set(key, {
        parent, direction: [0, 0, 0], scale: 0, mass: 0, voters: onGrowth || splitOnStall ? [] : null,
      });
      const sum = sums.get(key);
      sum.voters?.push(i);
      const { position, weight } = points[i];
      const origin = nodes[parent].position;
      // Scale by the largest weight seen at this parent to avoid overflow.
      if (weight > sum.scale) {
        const ratio = sum.scale / weight;
        for (let j = 0; j < 3; j++) sum.direction[j] *= ratio;
        sum.mass *= ratio;
        sum.scale = weight;
      }
      const w = weight / sum.scale;
      for (let j = 0; j < 3; j++)
        sum.direction[j] += w * ((position[j] - origin[j]) / nearest[i]);
      sum.mass += w;
    }

    // Finish all votes before inserting anything. New nodes can capture
    // points immediately, but they can only cast a new branch next time.
    const start = nodes.length;
    const proposals = [...sums.values()].sort((a, b) => a.parent - b.parent);
    for (const { parent, direction, mass, voters } of proposals) {
      if (nodes.length >= maxNodes) break;
      const { position, parent: previous } = nodes[parent];
      for (let j = 0; j < 3; j++) {
        const tangent = previous < 0 ? 0 : (position[j] - nodes[previous].position[j]) / step;
        direction[j] = direction[j] / mass + inertia * tangent + drift[j];
      }
      const norm = Math.hypot(...direction);
      if (norm < 1e-12 || !Number.isFinite(norm)) continue;
      accept(parent, position.map((x, j) => x + step * (direction[j] / norm)), voters);
    }
    if (splitOnStall && nodes.length === start) {
      for (const { parent, voters } of proposals) {
        if (nodes.length >= maxNodes) break;
        split(parent, voters);
      }
    }
    const count = nodes.length - start;
    reason = count ? limitReason() : 'stalled';
    return count;
  }

  return {
    nodes, active, advance,
    get done() { return reason !== null; },
    get reason() { return reason; },
    get iteration() { return iteration; },
    get remaining() { return remaining; },
  };
}

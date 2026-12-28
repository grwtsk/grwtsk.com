import assert from 'node:assert/strict';
import test from 'node:test';
import { createColony } from '../src/colonization/model.js';
import { growthTrace } from '../src/colonization/trace.js';

const site = (x, y = 0, z = 0, weight = 1) => ({ position: [x, y, z], weight });
const distance = (a, b) => Math.hypot(...a.map((x, j) => x - b[j]));
const close = (a, b) => assert.ok(distance(a, b) < 1e-10, `${a} differs from ${b}`);

test('capture includes roots and both radius boundaries, preserving the input order', () => {
  const attractors = [site(3), site(-0.25), site(0), site(3)];
  const colony = createColony({ attractors, influence: 3, step: 1, kill: 0.25 });
  assert.deepEqual(colony.active, Uint8Array.of(1, 0, 0, 1));
  assert.equal(colony.remaining, 2);
  assert.equal(colony.reason, null);
  assert.equal(colony.done, false);
  for (let i = 1; i <= 3; i++) {
    assert.equal(colony.advance(), 1);
    assert.deepEqual(colony.nodes[i], { position: [i, 0, 0], parent: i - 1, birth: i });
  }
  assert.equal(colony.reason, 'exhausted');
  assert.equal(colony.remaining, 0);
  assert.deepEqual(colony.active, new Uint8Array(4));
  assert.equal(colony.advance(), 0);
  assert.equal(colony.iteration, 3);
});

test('the distance filter preserves inclusive 3D boundaries across numeric scales', () => {
  for (const scale of [1, 1e-160, 1e-200, 1e160]) {
    const radius = Math.hypot(scale, scale, scale);
    // Squaring the radius can round down, underflow or overflow.
    const targets = [site(scale, scale, scale), site(scale, scale, scale * 1.01)];
    const colony = createColony({
      attractors: targets, influence: radius, step: scale, kill: radius,
    });
    assert.deepEqual(colony.active, Uint8Array.of(0, 1));
    assert.equal(colony.advance(), 0);
  }
});

test('ties choose the earliest node and both parents vote before either captures', () => {
  const roots = [[0, 0, 0], [2, 0, 0]];
  const tie = createColony({ roots, attractors: [site(1)], influence: 1, step: 1, kill: 0 });
  assert.equal(tie.advance(), 1);
  assert.deepEqual(tie.nodes[2], { position: [1, 0, 0], parent: 0, birth: 1 });
  assert.equal(tie.reason, 'exhausted');

  const pair = createColony({ roots, attractors: [site(1.1), site(0.85)], step: 1.2, kill: 0.15 });
  assert.equal(pair.advance(), 2);
  assert.deepEqual(pair.nodes.slice(2).map(n => n.parent), [0, 1]);
  assert.equal(pair.reason, 'exhausted');
});

test('growth emits the exact voters before a sibling can capture them', () => {
  const events = [];
  const colony = createColony({
    roots: [[0, 0, 0], [2, 0, 0]], step: 0.9, kill: 0.16,
    attractors: [site(0.95), site(1.05), { ...site(1.05), eligible: [1] }],
    onGrowth(index, voters) {
      assert.equal(colony.nodes.length, index + 1);
      events.push({ index, voters, active: [...colony.active] });
    },
  });
  assert.deepEqual(events, []);
  assert.equal(colony.advance(), 2);
  // The earlier child captures target 1, which voted for the later child.
  assert.equal(colony.reason, 'exhausted');
  assert.equal(colony.advance(), 0);
  assert.deepEqual(events, [
    { index: 2, voters: [0], active: [0, 0, 1] },
    { index: 3, voters: [1, 2], active: [0, 0, 0] },
  ]);
});

test('only accepted branches emit votes, with no events for roots or duplicate growth', () => {
  const events = [];
  const input = { roots: [[-1, 0, 0], [1, 0, 0]], step: 1, kill: 0,
    attractors: [site(-0.3), site(0.3)] };
  assert.throws(() => createColony({ ...input, onGrowth: true }), /onGrowth/);
  const colony = createColony({ ...input, onGrowth: (index, voters) => events.push([index, voters]) });
  while (!colony.done) colony.advance();
  assert.deepEqual(events, [[2, [0]]]);
});

test('trace votes retain target identity and metadata through death sorting', () => {
  const field = {
    roots: [[0, 0, 0], [8, 0, 0]], step: 1, kill: 0, influence: 3,
    attractors: [
      { ...site(6), label: 7, eligible: [1], weight: 2.5, color: [1, 0, 2] },
      { ...site(8), label: 11, eligible: [0] },
      { position: [0, 0, 0], label: 2 },
      { ...site(7), label: 3, eligible: [1] },
    ],
  };
  const trace = growthTrace(field);
  field.attractors[0].eligible[0] = 0;
  field.attractors[0].position[0] = 99;
  field.attractors[0].color[0] = 10;
  assert.deepEqual(trace.targets, [
    { ...site(0), label: 2, eligible: undefined, color: undefined, death: 0 },
    { ...site(7), label: 3, eligible: [1], color: undefined, death: 1 },
    { ...site(6), label: 7, eligible: [1], weight: 2.5, color: [1, 0, 2], death: 2 },
    { ...site(8), label: 11, eligible: [0], color: undefined, death: Infinity },
  ]);
  assert.equal(trace.remaining, 1);
  assert.equal(trace.votes.length, trace.nodes.length);
  assert.deepEqual(trace.votes.slice(0, trace.roots), [[], []]);
  assert.deepEqual(trace.votes[2].map(target => target.label), [7, 3]);
  assert.deepEqual(trace.votes[3].map(target => target.label), [7]);
  assert.equal(trace.votes[2][0], trace.targets[2]);
  assert.equal(trace.votes[2][1], trace.targets[1]);
  assert.equal(trace.votes[3][0], trace.targets[2]);
  assert.deepEqual(trace.votes[3][0].color, [1, 0, 2]);
  assert.ok(trace.targets.every(target => !('phase' in target)));
});

test('color metadata has no effect on a target’s geometric vote or capture', () => {
  const field = { influence: 2, step: 0.125, kill: 0.1, attractors: [site(1, 0, 0, 3), site(0, 1, 0, 4)] };
  const plain = growthTrace(field);
  assert.ok(plain.targets.every(target => target.color === undefined));
  field.attractors[0].color = [0, 0, 0];
  field.attractors[1].color = [100000, 250000, 149500];
  const colored = growthTrace(field);
  assert.deepEqual(colored.nodes, plain.nodes);
  assert.deepEqual(colored.targets.map(t => t.death), plain.targets.map(t => t.death));
  assert.deepEqual(colored.votes.map(row => row.map(t => t.weight)), plain.votes.map(row => row.map(t => t.weight)));
});

test('changing incidence alone redirects branches at fixed weights and multiplicities', () => {
  const roots = [[-1, 0, 0], [1, 0, 0], [0, 3, 0]];
  const targets = [site(-0.5, 1), site(0.5, -1), site(0, 2.75)];
  // Every target admits two roots and every root has two votes available.
  // Only the assignment of the first two targets changes.
  function grow(incidence) {
    const attractors = targets.map((point, i) => ({ ...point, eligible: incidence[i] }));
    const colony = createColony({ roots, attractors, influence: 2.5, step: 0.5, kill: 0.05 });
    assert.equal(colony.advance(), 2);
    const children = colony.nodes.slice(roots.length);
    assert.deepEqual(children.map(child => child.parent), [0, 1]);
    return children;
  }
  const direct = grow([[0, 2], [1, 2], [0, 1]]);
  const crossed = grow([[1, 2], [0, 2], [0, 1]]);
  assert.ok(direct[0].position[1] > 0 && direct[1].position[1] < 0);
  assert.ok(crossed[0].position[1] < 0 && crossed[1].position[1] > 0);
});

test('disjoint vortex lineages can reach the same point without blocking one another', () => {
  const field = {
    roots: [[-1, 0, 0], [1, 0, 0]],
    attractors: [0, 1].map(i => ({ ...site(0), eligible: [i] })),
    influence: 2, step: 1, kill: 0, independentRoots: true,
  };
  const trace = growthTrace(field);
  assert.equal(trace.reason, 'exhausted');
  assert.deepEqual(trace.nodes.slice(2).map(n => n.parent), [0, 1]);
  assert.ok(trace.targets.every(t => t.death === 1));
  assert.equal(growthTrace({ ...field, independentRoots: false }).reason, 'stalled');
  assert.throws(() => createColony({ ...field, roots: [field.roots[0], field.roots[0]] }),
    /Coincident roots/);
});

test('an ineligible lineage cannot capture coincident targets at any depth', () => {
  const roots = [[0, 0, 0], [8, 0, 0]];
  const first = [0], second = [1];
  const attractors = [
    { ...site(3), eligible: first },
    ...[0, 1, 2, 3].map(x => ({ ...site(x), eligible: second })),
    { ...site(8), eligible: [] },
  ];
  const colony = createColony({ roots, attractors, influence: 3, step: 1, kill: 0 });
  first[0] = 1;
  second[0] = 0;
  assert.equal(colony.remaining, attractors.length);
  for (let step = 1; step <= 3; step++) {
    assert.equal(colony.advance(), 1);
    assert.deepEqual(colony.nodes.at(-1), {
      parent: step === 1 ? 0 : step, position: [step, 0, 0], birth: step,
    });
  }
  assert.deepEqual(colony.active, Uint8Array.of(0, 1, 1, 1, 1, 1));
  assert.equal(colony.advance(), 0);
  assert.equal(colony.reason, 'stalled');
});

test('eligibility is a set of valid root indices and preserves earliest-node ties', () => {
  const roots = [[-1, 0, 0], [1, 0, 0]];
  const grow = eligible => createColony({ roots, attractors: [{ ...site(0), eligible }],
    influence: 1, kill: 0, step: 1 });
  for (const invalid of [null, '0', 1, new Set([0]), [2], [0, -1], [0.5], [NaN], ['0'], Array(1)])
    assert.throws(() => grow(invalid), /eligible root/);
  const all = grow(undefined);
  const reversed = grow([1, 0, 1]);
  const restricted = grow([1]);
  for (const colony of [all, reversed, restricted]) {
    assert.equal(colony.advance(), 1);
    assert.equal(colony.reason, 'exhausted');
  }
  assert.deepEqual(all.nodes, reversed.nodes);
  assert.equal(reversed.nodes.at(-1).parent, 0);
  assert.equal(restricted.nodes.at(-1).parent, 1);
});

test('unit directions receive weights independent of distance, with optional drift and inertia', () => {
  const weighted = createColony({
    attractors: [site(2, 0, 0, 3), site(0, 4, 0, 4)], influence: 4, step: 0.5,
  });
  weighted.advance();
  close(weighted.nodes[1].position, [0.3, 0.4, 0]);
  const large = createColony({
    attractors: [site(1, 0, 0, Number.MAX_VALUE), site(0, 1, 0, Number.MAX_VALUE)],
    bias: [0, 0, 0.5], step: Math.sqrt(3),
  });
  large.advance();
  close(large.nodes[1].position, [1, 1, 1]);
  const bent = createColony({ attractors: [site(1), site(1, 1)], step: 1, inertia: 1 });
  bent.advance();
  bent.advance();
  close(bent.nodes[2].position, [1 + Math.SQRT1_2, Math.SQRT1_2, 0]);
});

test('empty, unreachable, balanced and overshooting configurations stop without random growth', () => {
  const empty = createColony({ attractors: [] });
  assert.equal(empty.reason, 'exhausted');
  assert.equal(empty.advance(), 0);
  assert.equal(empty.iteration, 0);
  for (const attractors of [[site(1.001)], [site(1), site(-1)]]) {
    const colony = createColony({ attractors });
    assert.equal(colony.advance(), 0);
    assert.equal(colony.nodes.length, 1);
    assert.equal(colony.reason, 'stalled');
    assert.equal(colony.remaining, attractors.length);
  }
  // A second growth would land on the root.
  const cycle = createColony({ attractors: [site(0.7)], step: 1, kill: 0 });
  assert.equal(cycle.advance(), 1);
  assert.equal(cycle.advance(), 0);
  assert.equal(cycle.reason, 'stalled');
  assert.equal(cycle.nodes.length, 2);
  // Two parents propose exactly the same new position.
  const duplicate = createColony({
    attractors: [site(-0.3), site(0.3)], roots: [[-1, 0, 0], [1, 0, 0]], step: 1, kill: 0,
  });
  assert.equal(duplicate.advance(), 1);
  assert.equal(duplicate.advance(), 0);
  assert.equal(duplicate.nodes.length, 3);
});

test('an occupied mean splits only after ordinary growth stops, with one vote per ray', () => {
  // The mean points down the x axis. The first child is no closer than
  // the root to either target, so the next mean repeats that child.
  const field = { attractors: [site(0.5, 2), site(0.5, -2)], influence: 3, step: 1, kill: 1 };
  const old = growthTrace(field);
  assert.equal(old.reason, 'stalled');
  assert.equal(old.remaining, 2);
  const fork = growthTrace({ ...field, splitOnStall: true });
  assert.deepEqual(fork.nodes.slice(0, old.nodes.length), old.nodes);
  assert.equal(fork.reason, 'exhausted');
  assert.equal(fork.remaining, 0);
  assert.deepEqual(fork.votes[1], fork.targets);
  for (const [k, target] of fork.targets.entries()) {
    const child = fork.nodes[k + 2];
    assert.equal(child.birth, 2);
    assert.equal(child.parent, 0);
    close(child.position, target.position.map(x => x / Math.hypot(...target.position)));
    assert.deepEqual(fork.votes[k + 2], [target]);
    assert.equal(target.death, 3);
  }
  assert.deepEqual(growthTrace({ ...field, splitOnStall: true }), fork);
});

test('split votes coalesce on a ray, preserve eligibility and obey both hard limits', () => {
  const input = {
    splitOnStall: true, roots: [[0, 0, 0], [0, 0.5, 0]], step: 1, kill: 1, influence: 3,
    attractors: [site(2), site(3), site(-2, 0, 0, 2), { ...site(2), eligible: [] }],
  };
  const trace = growthTrace(input);
  assert.deepEqual(trace.nodes.slice(2, 4).map(n => n.position), [[1, 0, 0], [-1, 0, 0]]);
  assert.deepEqual(trace.votes[2].map(t => t.position[0]), [2, 3]);
  assert.deepEqual(trace.votes[3].map(t => t.position[0]), [-2]);
  assert.equal(trace.remaining, 1);
  assert.equal(trace.reason, 'stalled');
  assert.equal(trace.targets.at(-1).death, Infinity);
  const limited = createColony({ ...input, maxNodes: 3 });
  assert.equal(limited.advance(), 1);
  assert.equal(limited.reason, 'maxNodes');
  assert.equal(limited.advance(), 0);
  const short = createColony({ ...input, maxSteps: 1 });
  assert.equal(short.advance(), 2);
  assert.equal(short.reason, 'maxSteps');
  assert.throws(() => createColony({ ...input, splitOnStall: 1 }), /splitOnStall/);
});

test('hard budgets are deterministic and terminal, including mid-generation limits', () => {
  const input = { attractors: [site(1), site(4)], roots: [[0, 0, 0], [3, 0, 0]] };
  const limited = createColony({ ...input, maxNodes: 3 });
  assert.equal(limited.advance(), 1);
  assert.equal(limited.nodes.at(-1).parent, 0);
  assert.equal(limited.reason, 'maxNodes');
  assert.equal(limited.advance(), 0);
  assert.equal(limited.iteration, 1);
  const short = createColony({ ...input, maxSteps: 1 });
  assert.equal(short.advance(), 2);
  assert.equal(short.reason, 'maxSteps');
  assert.equal(short.advance(), 0);
  assert.equal(short.iteration, 1);
  assert.equal(createColony({ ...input, maxSteps: 0 }).reason, 'maxSteps');
  assert.equal(createColony({ ...input, maxNodes: 2 }).reason, 'maxNodes');
});

test('incremental nearest assignment agrees with a full Euclidean scan on each generation', () => {
  const attractors = Array.from({ length: 120 }, (_, i) =>
    site(0.85 * Math.sin(1.3 * i), Math.cos(2.1 * i), 0.7 * Math.sin(3.5 * i), 1 + i % 5));
  const config = { attractors, roots: [[-0.4, 0, 0], [0.4, 0, 0]], influence: 0.9,
    step: 0.1, kill: 0.13, maxSteps: 24 };
  const colony = createColony(config);
  const replay = createColony(config);
  while (!colony.done) {
    const sums = new Map();
    for (const [i, { position, weight }] of attractors.entries()) {
      const distances = colony.nodes.map(node => distance(position, node.position));
      const d = Math.min(...distances);
      assert.equal(colony.active[i], Number(d > config.kill));
      if (!colony.active[i] || d > config.influence) continue;
      const parent = distances.indexOf(d);
      const origin = colony.nodes[parent].position;
      if (!sums.has(parent)) sums.set(parent, [0, 0, 0]);
      const sum = sums.get(parent);
      for (let j = 0; j < 3; j++) sum[j] += weight * (position[j] - origin[j]) / d;
    }
    const before = colony.nodes.length;
    assert.equal(colony.advance(), replay.advance());
    assert.deepEqual(colony.nodes, replay.nodes);
    assert.equal(colony.remaining, colony.active.reduce((a, b) => a + b, 0));
    const expected = [];
    for (const [parent, sum] of [...sums.entries()].sort(([a], [b]) => a - b)) {
      const norm = Math.hypot(...sum);
      if (norm < 1e-12) continue;
      const next = colony.nodes[parent].position.map((x, j) => x + config.step * sum[j] / norm);
      if (colony.nodes.slice(0, before).some(node => distance(next, node.position) < 1e-8) ||
          expected.some(node => distance(next, node.position) < 1e-8)) continue;
      expected.push({ parent, position: next });
    }
    assert.equal(colony.nodes.length, before + expected.length);
    for (const [i, node] of colony.nodes.slice(before).entries()) {
      assert.equal(node.parent, expected[i].parent);
      assert.ok(node.parent < before);
      assert.equal(node.birth, colony.iteration);
      assert.ok(node.position.every(Number.isFinite));
      close(node.position, expected[i].position);
      assert.ok(Math.abs(distance(node.position, colony.nodes[node.parent].position) - config.step) < 1e-12);
    }
  }
  assert.ok(colony.nodes.length > 50);
});

test('inputs are copied, invalid data is rejected and overflow cannot create invalid geometry', () => {
  for (const options of [
    { influence: 0 }, { step: -1 }, { kill: NaN }, { kill: -1 }, { kill: 2 },
    { bias: [0, 2] }, { bias: [0, Infinity, 0] }, { inertia: -1 }, { maxSteps: 1.5 },
    { maxSteps: -1 }, { maxNodes: 0 }, { maxNodes: Infinity }, { roots: [] },
    { roots: [[0, 0, 0], [0, 0, 0]] }, { roots: [[0, 0, NaN]] },
    { attractors: [site(0, 1, 2, null)] }, { attractors: [site(1, 2, 3, 0)] },
    { attractors: [site(Infinity)] }, { attractors: [site(1, 0, 0, Infinity)] },
    { attractors: [{ position: Array(3) }] },
  ]) assert.throws(() => createColony({ attractors: [], ...options }));
  const roots = [[0, 0, 0]], attractors = [{ position: [0, 0, 1] }], bias = [0, 0, 0];
  const colony = createColony({ roots, attractors, bias, step: 1 });
  roots[0][0] = attractors[0].position[0] = bias[0] = 3;
  colony.advance();
  assert.deepEqual(colony.nodes[1].position, [0, 0, 1]);
  const huge = createColony({
    roots: [[1e308, 0, 0]], attractors: [site(1.5e308)], influence: 1e308, step: 1e308,
  });
  assert.equal(huge.advance(), 0);
  assert.equal(huge.reason, 'stalled');
});

test('Fibonacci handles share a derivative at every joint and leave the surface inward', () => {
  const field = {
    roots: [[1, 0, 0]], spherical: true, step: 0.1, kill: 0.06, influence: 2,
    splitOnStall: true, attractors: [site(0.2, 0.5), site(0.2, -0.5)],
  };
  const trace = growthTrace(field);
  const straight = createColony(field);
  while (!straight.done) straight.advance();
  assert.deepEqual(trace.nodes, straight.nodes);
  assert.ok(trace.limbs.length > 6);
  const children = new Map();
  const depth = [0], fib = [1, 1];
  for (const [i, limb] of trace.limbs.entries()) {
    const { start, control1, control2, end } = limb;
    const { parent } = trace.nodes[i + 1];
    const d = depth[parent] + 1;
    depth.push(d);
    children.set(parent, 1 + (children.get(parent) ?? 0));
    if (fib.length <= d + 1) fib.push(fib[d] + fib[d - 1]);
    assert.ok(Math.abs(distance(end, control2) - 0.05 * fib[d] / fib[d + 1]) < 1e-12);
    if (parent === 0) close(control1, [0.95, 0, 0]);
    else close(control1, start.map((x, j) => 2 * x - trace.limbs[parent - 1].control2[j]));
  }
  assert.ok([...children.values()].some(n => n > 1));
});

test('one physical origin launches a weighted step per prime without ordering labels', () => {
  const initial = [
    { ...site(1, 0, 0, 3), label: 13 },
    { ...site(-1), label: 3 },
    { ...site(0, 1), label: 13 },
  ];
  const field = { roots: [[0, 0, 0]], attractors: initial, step: 0.1,
    influence: 1, kill: 0.05, splitRootByLabel: true, maxSteps: 1 };
  const trace = growthTrace(field);
  assert.equal(trace.roots, 1);
  assert.equal(trace.nodes.length, 3);
  close(trace.nodes[1].position, [0.3 / Math.sqrt(10), 0.1 / Math.sqrt(10), 0]);
  close(trace.nodes[2].position, [-0.1, 0, 0]);
  assert.deepEqual(trace.votes[1].map(t => t.label), [13, 13]);
  assert.deepEqual(trace.votes[2].map(t => t.label), [3]);
  assert.deepEqual(growthTrace({ ...field, attractors: initial.map(t =>
    ({ ...t, label: 20 - t.label })) }).nodes, trace.nodes);
  assert.equal(growthTrace({ ...field, splitRootByLabel: false }).nodes.length, 2);
  assert.throws(() => createColony({ ...field, splitRootByLabel: 1 }), TypeError);
});

test('tightening target bounds preserves the complete one-label growth history', () => {
  const field = {
    attractors: Array.from({ length: 250 }, (_, i) => ({
      label: 2, weight: i % 5 + 1,
      position: [Math.sin(i * 13), Math.cos(i * 7), Math.sin(i * 3)],
    })),
    step: 0.075, kill: 0.1, influence: 2, splitOnStall: true,
  };
  const baseline = growthTrace(field);
  assert.equal(baseline.reason, 'exhausted');
  assert.deepEqual(growthTrace({ ...field, splitRootByLabel: true }), baseline);
});

test('dense contact bounds respect overlapping, sparse and empty lineage restrictions', () => {
  const roots = Array.from({ length: 16 }, (_, i) => [i / 8 - 1, 0, 0]);
  const groups = [undefined, [0, 1, 7, 9], [5, 6, 7, 9, 11], [13], []];
  const attractors = Array.from({ length: 1024 }, (_, i) => ({
    ...site(Math.sin(i), Math.cos(i * 7), Math.sin(i * 13)), eligible: groups[i % groups.length],
  }));
  const field = { roots, attractors, step: 0.1, kill: 0.13, influence: 2, maxSteps: 12 };
  // Both runs hit the budget before any stall, so splitting is immaterial.
  const baseline = growthTrace(field);
  assert.equal(baseline.reason, 'maxSteps');
  assert.ok(baseline.remaining < attractors.length);
  assert.deepEqual(growthTrace({ ...field, splitOnStall: true }), baseline);
});

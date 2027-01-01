import assert from 'node:assert/strict';
import test from 'node:test';
import { rotationFlow } from '../src/colonization/flow.js';
import { budResonance } from '../src/colonization/resonance.js';
import { Vector3 } from 'three';
import { createFluid } from '../src/colonization/fluid.js';
import { lightSpeed, referenceMass, referenceRate, referenceTime } from '../src/colonization/dynamics.js';
import { orbit } from '../src/colonization/camera.js';
import { drawingGeometry } from '../src/colonization/render.js';
import { growthTrace, visibleAt } from '../src/colonization/trace.js';

const near = (actual, expected, tolerance = 1e-10) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} differs from ${expected}`);

const still = [0, 0, 0], dt = 1 / 60;
function pair() {
  const nodes = [
    { parent: -1, position: [0, 0, 0] }, { parent: 0, position: [0.1, 0, 0] },
    { parent: 1, position: [0.2, 0.1, 0] }, { parent: 1, position: [0.2, -0.1, 0] },
  ];
  const limbs = nodes.slice(1).map(({ position, parent }) => ({ start: nodes[parent].position, end: position }));
  return { nodes, limbs, roots: 1, weightUnit: 1, votes: [[], [], [{ weight: 1 }], [{ weight: 8 }]] };
}

// Prescribe a uniform velocity to isolate the response of differently sized
// buds, and record the actual impulses given back to the grid.
function uniform(speed, samples = [], impulses = []) {
  return {
    maxStep: dt,
    step: () => true,
    exchange: () => ({
      limit: Infinity,
      place(_slot, point) { samples.push(point.slice()); },
      gather(_slot, out) { for (let k = 0; k < 3; k++) out[k] = speed[k]; },
      react(_slot, impulse) { impulses.push(impulse.slice()); },
      commit() {},
    }),
  };
}

test('orbit decay uses the grid viscosity and only the revealed collision volumes', () => {
  const trace = pair();
  const flow = rotationFlow(trace);
  const thick = rotationFlow(trace, { fluid: createFluid({ viscosity: 0.07 }) });
  const first = { complete: 2, edges: 2, growth: 0 };
  near(flow.releaseTime({ complete: 0 }), 0.08);
  near(thick.releaseTime({ complete: 0 }), 0.04);
  near(flow.releaseTime(first), 0.08);
  near(flow.releaseTime({ complete: 2, edges: 3, growth: 1 / 8 }), 0.08);
  // Equal radii, masses 1 and 8, drag coefficients 1 and 2.
  near(flow.releaseTime(), 0.08 * 9 / 3);
  near(thick.releaseTime(), 0.5 * flow.releaseTime());
  near(flow.releaseTime(first), 0.08);
  trace.nodes[3].position = [0.4, -0.2, 0];
  near(rotationFlow(trace).releaseTime(), 0.08 * (1 + 4 * 8) / (1 + 4 * 2));
  for (const i of [2, 3]) trace.votes[i][0].weight = 8;
  near(rotationFlow(trace).releaseTime(), 4 * 0.08);
});

const resonantFlow = (trace, options) => rotationFlow(trace, { ...options, createResonance: budResonance });
const sound = { binHz: 100, power: Float64Array.from({ length: 200 }, (_, j) => j === 10 ? 0.0001 : 0) };
const silence = { binHz: 100, power: new Float64Array(200) };

test('the public flow accepts predictive pressure but ignores acoustic forcing', () => {
  const flow = rotationFlow(pair(), { cells: 8 });
  assert.equal(flow.advance(dt, still, undefined, sound), false);
  assert.ok(flow.advance(dt, still, undefined, sound, { node: 2, strength: 1 }));
  assert.ok(flow.activity(2) > 0);
  assert.equal(flow.activity(3), 0);
});

test('orbit samples include the background and projected vortex at the latest world tip', () => {
  const trace = pair(), fluid = createFluid({ cells: 8, spin: 2, axialSpeed: -0.3, gravityStrength: 1 });
  const flow = rotationFlow(trace, { fluid }), out = new Float64Array(6);
  assert.equal(flow.gridSpacing, fluid.spacing);
  near(flow.readOrbit(3, out), 8 * referenceMass);
  assert.deepEqual([...out], [0.2, -0.1, 0, 0.2, 0.4, -0.3]);
  flow.setDisk((x, y, z, dest, j) => {
    dest[j] = -y;
    dest[j + 1] = x;
    dest[j + 2] = z / 2;
  });
  flow.gravityAt();
  flow.advance(dt, [0.3, 0.2, 1]);
  const version = flow.version;
  near(flow.readOrbit(3, out), 8 * referenceMass);
  assert.equal(flow.version, version);
  const tip = trace.nodes[3].position.map((v, k) => v + flow.offsets[9 + k]);
  assert.notDeepEqual(tip, [0.1, 0.2, 0]);
  assert.deepEqual([...out], [...tip, ...fluid.sample(tip, [])]);
  assert.notDeepEqual([...out.slice(3)], [-2 * tip[1], 2 * tip[0], -0.3]);
  flow.stop();
  flow.readOrbit(3, out);
  assert.deepEqual([...out.slice(3)], still);
});

test('orbit mass and position follow the revealed Bézier tip, including pause and rewind', t => {
  const trace = growthTrace({
    attractors: [{ position: [0.25, 0.75, 0.1], weight: 2 }], step: 0.1, kill: 0.09, weightUnit: 0.5,
  });
  const flow = rotationFlow(trace, { cells: 8, spin: 1 }), drawing = drawingGeometry(trace);
  t.after(drawing.dispose);
  const i = trace.nodes.length - 1, out = Array(6).fill(NaN);
  const cut = visibleAt(trace, trace.duration - 0.35);
  const check = cut => {
    near(flow.readOrbit(i, out), 4 * referenceMass * cut.growth);
    drawing.update(cut, true, flow);
    assert.deepEqual(new Float32Array(out.slice(0, 3)), drawing.points.attributes.position.array.slice(3, 6));
  };
  assert.equal(flow.readOrbit(i - 1, out), 0);
  assert.equal(flow.readOrbit(i, out, visibleAt(trace, 0)), 0);
  assert.deepEqual(out, Array(6).fill(0));
  flow.advance(2 * dt, still, cut);
  check(cut);
  const earlier = visibleAt(trace, trace.duration - 0.6);
  flow.advance(0, still, earlier);
  check(earlier);
  flow.opticalField(visibleAt(trace, 0));
  assert.equal(flow.readOrbit(i, out), 0);
  assert.deepEqual(out, Array(6).fill(0));
});

test('disk transport winds moving tips between exchange steps while preserving the material spring state', () => {
  const trace = pair(), samples = [], speed = [0.3, -0.2, 0.6];
  const flow = resonantFlow(trace, { fluid: uniform(speed, samples) });
  const control = resonantFlow(trace, { fluid: uniform(speed) });
  const root = [0, 0.45, 0];
  for (const f of [flow, control]) f.pin(root);
  const version = flow.version;
  flow.setDisk();
  assert.equal(flow.version, version);
  let turns = 0;
  flow.setDisk((x, y, z, out, j) => {
    turns++;
    out[j] = -y;
    out[j + 1] = x;
    out[j + 2] = 0.1 * z;
  });
  function position(i) {
    const [x, y, z] = trace.nodes[i].position.map((v, k) => v + control.offsets[3 * i + k]);
    return [-y, x, 0.1 * z];
  }
  const expected = [];
  for (let step = 0; step < 2; step++) {
    expected.push(position(2), position(3));
    control.advance(dt, still, undefined, sound);
  }
  flow.advance(2 * dt, still, undefined, sound);
  assert.equal(samples.length, expected.length);
  samples.forEach((p, i) => p.forEach((x, k) => near(x, expected[i][k])));
  const world = flow.offsets;
  assert.equal(flow.offsets, world);
  assert.equal(turns, 6);
  assert.deepEqual([...world.slice(0, 3)], root);
  for (let k = 0; k < 3; k++) {
    near(3 * world[3 + k], root[k] + world[6 + k] + world[9 + k]);
    for (const i of [2, 3]) near(trace.nodes[i].position[k] + world[3 * i + k], position(i)[k]);
  }
  for (const i of [2, 3]) near(flow.activity(i), control.activity(i));
  flow.setDisk();
  assert.deepEqual(flow.offsets, control.offsets);
  flow.advance(dt, still, undefined, sound);
  control.advance(dt, still, undefined, sound);
  assert.deepEqual(flow.offsets, control.offsets);
});

test('stop keeps the deformed tree and resumes its tethers with zero initial velocity', () => {
  const fluid = createFluid({ cells: 8 }), flow = resonantFlow(pair(), { fluid });
  flow.advance(0.1, [0.6, -0.2, 0.7], undefined, sound, { node: 3, strength: 1 });
  const before = flow.offsets.slice(), version = flow.version;
  assert.ok(flow.activity(3) > 0 && flow.slip > 0);
  flow.stop();
  flow.stop();
  assert.equal(flow.advance(0, still), false);
  assert.equal(flow.version, version);
  assert.equal(flow.slip, 0);
  assert.equal(fluid.diagnostics().energy, 0);
  assert.deepEqual(flow.offsets, before);
  for (const i of [2, 3]) assert.equal(flow.activity(i), 0);
  // With zero velocity and no old pressure or drift, the next update
  // has only the implicit elastic return on the displaced tips.
  assert.ok(flow.advance(dt, still));
  for (const [j, d] of [[6, 1], [9, 2]]) {
    const after = flow.offsets.slice(j, j + 3), r = Math.hypot(...after);
    assert.ok(r < Math.hypot(...before.slice(j, j + 3)));
    const a = dt ** 2 * referenceRate * d / (referenceTime * d ** 2 + dt);
    for (let k = 0; k < 3; k++) near(after[k] * (1 + a / (1 - r / 0.2)), before[j + k], 1e-14);
  }
});

test('a forecast applies cross-sectional pressure along only the selected tangent', () => {
  const trace = pair();
  trace.limbs[2].control2 = [0.2, -0.1, -0.1];
  for (const strength of [0.2, 1, 2]) {
    const impulses = [], flow = rotationFlow(trace, { fluid: uniform(still, [], impulses) });
    flow.advance(dt, still, undefined, undefined, { node: 3, strength });
    assert.deepEqual(impulses[0], still);
    assert.deepEqual([...flow.offsets.slice(6, 11)], [0, 0, 0, 0, 0]);
    const s = flow.offsets[11], v = s / dt;
    assert.ok(s > 0);
    const d = 2, drag = 3 * Math.PI * 0.035 * 0.025 * d;
    const pressure = 0.08 * drag * d * Math.min(1, strength);
    near(impulses[1][2], dt * (pressure - drag * v), 1e-17);
    const amplitude = Math.hypot(s, v / Math.sqrt(3.5 / (0.08 * d)));
    near(flow.activity(3), amplitude / (amplitude + 0.08 / 3.5));
    for (const i of [0, 1, 2]) assert.equal(flow.activity(i), 0);
  }
});

test('predicted motion alone drives the fluid and feeds back into neighboring buds', () => {
  const fluid = createFluid({ cells: 8 });
  const flow = resonantFlow(pair(), { fluid });
  const forecast = { node: 2, strength: 0.75 };
  assert.ok(flow.advance(dt, still, undefined, undefined, forecast));
  assert.ok(flow.activity(2) > 0);
  assert.equal(flow.activity(3), 0);
  assert.ok(fluid.diagnostics().energy > 0);
  assert.ok(fluid.diagnostics().after < 1e-12);
  flow.advance(dt, still);
  assert.ok(flow.activity(3) > 0);
  for (let i = 0; i < 30; i++) {
    forecast.strength = flow.activity(2);
    flow.advance(dt, [1, -0.5, 0.2], undefined, sound, forecast);
    for (const node of [2, 3]) assert.ok(flow.activity(node) > 0 && flow.activity(node) < 1);
  }
  flow.advance(dt, still, { complete: 0, edges: 0, growth: 0 }, undefined, forecast);
  assert.equal(flow.activity(2), 0);
  assert.equal(flow.activity(3), 0);
});

test('hidden, interior and zero-strength predictions leave the solver undriven', () => {
  const flow = resonantFlow(pair(), { cells: 8 });
  for (const forecast of [{ node: 2, strength: 0 }, { node: 1, strength: 1 }, { node: 3, strength: 1 }])
    assert.equal(flow.advance(dt, still, { complete: 2, edges: 2, growth: 0 }, undefined, forecast), false);
  assert.equal(flow.version, 0);
  const drive = [1, -0.5, 0.2];
  const control = resonantFlow(pair(), { cells: 8 });
  flow.advance(0.1, drive, undefined, sound, { node: 3, strength: 0 });
  control.advance(0.1, drive, undefined, sound);
  assert.deepEqual(flow.offsets, control.offsets);
});

test('sound alone flexes the buds along their branches and the tether relaxes in silence', () => {
  const fluid = createFluid({ cells: 8 });
  const flow = resonantFlow(pair(), { fluid });
  assert.equal(flow.advance(dt, still, undefined, silence), false);
  assert.ok(flow.advance(0.1, still, undefined, sound));
  assert.ok(fluid.diagnostics().energy > 0);
  assert.ok(fluid.diagnostics().after < 1e-12);
  assert.deepEqual([...flow.offsets.slice(0, 3)], still);
  assert.ok(flow.offsets[6] > 0 && flow.offsets[9] > 0);
  assert.ok(flow.offsets[7] > 0 && flow.offsets[10] < 0);
  for (let k = 0; k < 3; k++) near(3 * flow.offsets[3 + k], flow.offsets[6 + k] + flow.offsets[9 + k]);
  const peak = Math.hypot(...flow.offsets);
  flow.advance(5, still);
  assert.ok(Math.hypot(...flow.offsets) < peak / 10);
});

test('the grid receives the opposite of each acoustic and drag impulse, excluding tension', () => {
  const cells = 8, h = 2.5 / cells;
  const fluid = createFluid({ cells });
  const flow = resonantFlow(pair(), { fluid });
  flow.advance(dt, still, undefined, sound);
  const momentum = [0, 0, 0];
  for (let i = 0; i < cells ** 3; i++) {
    const center = still.map((_, k) => (Math.floor(i / cells ** k) % cells + 0.5) * h - 1.25);
    const u = fluid.sample(center, []);
    for (let k = 0; k < 3; k++) momentum[k] += h ** 3 * u[k];
  }
  assert.ok(Math.hypot(...momentum) > 1e-8);
  for (const [index, d] of [[6, 1], [9, 2]]) {
    const mass = 0.08 * 3 * Math.PI * 0.035 * 0.025 * d ** 3;
    const s = flow.offsets.slice(index, index + 3);
    const K = mass * (3.5 / 0.08 / d) / (1 - Math.hypot(...s) / 0.2);
    for (let k = 0; k < 3; k++) momentum[k] += mass * s[k] / dt + dt * K * s[k];
  }
  for (const total of momentum) near(total, 0, 1e-15);
});

test('acoustic forcing follows the fluid substeps and a silent spectrum leaves rotation unchanged', () => {
  const run = (hz, sample) => {
    const fluid = createFluid({ cells: 8 }), flow = resonantFlow(pair(), { fluid });
    for (let i = 0; i < hz; i++) flow.advance(1 / hz, [0.6, -0.2, 0.7], undefined, sample);
    assert.ok(fluid.diagnostics().after < 1e-12);
    return flow.offsets;
  };
  assert.deepEqual(run(30, sound), run(60, sound));
  assert.deepEqual(run(30, silence), run(30));
  assert.notDeepEqual(run(30, sound), run(30));
});

test('partial growth retunes the same bud, with no drive on hidden buds', () => {
  const drive = cut => {
    const impulses = [];
    const flow = resonantFlow(pair(), { fluid: uniform(still, [], impulses) });
    flow.advance(dt, still, cut, sound);
    return impulses;
  };
  const first = drive({ complete: 2, edges: 2, growth: 0 });
  assert.equal(first.length, 1);
  const same = drive({ complete: 2, edges: 3, growth: 1 / 8 });
  assert.deepEqual(same[0], first[0]);
  near(same[1][0], first[0][0], 1e-16);
  near(same[1][1], -first[0][1], 1e-16);
  assert.notEqual(drive()[1][0], same[1][0]);
});

test('eightfold volume gives fourfold relaxation time in the same local fluid', () => {
  const samples = [], impulses = [];
  const fluid = uniform([0, 0, 0.5], samples, impulses);
  const trace = pair(), flow = rotationFlow(trace, { fluid });
  const before = structuredClone(trace);
  assert.equal(flow.version, 0);
  flow.advance(dt, still);
  assert.deepEqual(samples, trace.nodes.slice(2).map(n => n.position));
  const small = flow.offsets[8], large = flow.offsets[11];
  // Independently recover the inertia coefficient from the force balance.
  function relaxation(x, d) {
    return (0.5 - x / dt - 3.5 * d * x / (1 - x / 0.2)) * dt ** 2 / x;
  }
  assert.ok(large > 0 && small > large);
  near(relaxation(small, 1), 0.08);
  near(relaxation(large, 2), 4 * relaxation(small, 1));
  for (const [i, x] of [small, large].entries()) {
    const diameter = 0.025 * (i + 1);
    const expected = dt * 3 * Math.PI * 0.035 * diameter * (0.5 - x / dt);
    near(impulses[i][2], expected, 1e-17);
  }
  flow.advance(dt, still);
  near(samples[2][2], small);
  near(samples[3][2], large);
  assert.deepEqual(trace, before);
});

test('revealed volume sets inertia and hidden buds shed their previous motion', () => {
  const impulses = [];
  const fluid = uniform([1, 0, 0], [], impulses);
  const flow = rotationFlow(pair(), { fluid });
  flow.advance(dt, still, { complete: 2, edges: 3, growth: 1 / 8 });
  near(flow.offsets[6], flow.offsets[9]);
  assert.deepEqual(impulses[0], impulses[1]);
  flow.advance(dt, still, { complete: 2, edges: 2, growth: 0 });
  assert.ok(flow.offsets[6] > 0);
  assert.equal(flow.offsets[9], 0);
  flow.advance(dt, still, { complete: 0, edges: 0, growth: 0 });
  assert.ok(flow.offsets.every(x => x === 0));
  assert.equal(impulses.length, 3);
});

test('real mixed-axis rotation, reversal and release move tethered buds while roots stay pinned', () => {
  const trace = pair();
  const flow = rotationFlow(trace, { cells: 8 });
  const anchor = [0, 0, 0];
  assert.equal(flow.advance(0, [0, 2, 0]), false);
  assert.equal(flow.advance(1, still), false);
  near(flow.offsets[3], anchor[0] / 3);
  flow.advance(0.1, [0, 2, 0]);
  assert.ok(flow.offsets[8] < flow.offsets[11] && flow.offsets[11] < 0);
  flow.advance(0.9, [0, -2, 0]);
  assert.ok(flow.offsets[8] > 0 && flow.offsets[11] > 0);
  for (const speed of [[20, 50, -30], [-25, -60, 40], still]) {
    flow.advance(0.25, speed);
    const q = flow.offsets;
    assert.deepEqual([...q.slice(0, 3)], anchor);
    for (const i of [6, 9]) assert.ok(Math.hypot(...q.slice(i, i + 3)) < 0.2);
    for (let k = 0; k < 3; k++) near(3 * q[3 + k], q[k] + q[6 + k] + q[9 + k]);
  }
  flow.advance(18, still);
  assert.ok(flow.offsets.slice(6).every(x => Math.abs(x) < 1e-6));
  assert.throws(() => flow.advance(-1, still), RangeError);
  assert.throws(() => flow.advance(1, [NaN, 0, 0]), RangeError);
});

test('frame subdivision leaves the fluid, branches and every bud in the same state', () => {
  const run = hz => {
    const flow = rotationFlow(pair(), { cells: 8 });
    for (let i = 0; i < hz; i++) flow.advance(1 / hz, [0.6, -0.2, 0.7]);
    return flow.offsets;
  };
  assert.deepEqual(run(30), run(60));
});

test('centered branches under fluid motion preserve fork continuity and exact attachment to every growing tip', () => {
  const trace = growthTrace({
    roots: [[0, 0, 0]], influence: 2, step: 0.25, kill: 0.1,
    attractors: [{ position: [-0.5, 1, 0], weight: 1 }, { position: [0.5, 1, 0], weight: 8 }],
  });
  const flow = rotationFlow(trace), drawing = drawingGeometry(trace);
  const { branchStart, control1, control2, branchEnd } = drawing.quads.attributes;
  const read = (a, i) => new Vector3().fromBufferAttribute(a, i);
  const initial = structuredClone(trace);
  const parents = new Set(trace.nodes.map(n => n.parent));
  for (const t of [trace.duration, 0, trace.duration - 0.25, trace.duration]) {
    const cut = visibleAt(trace, t);
    flow.advance(0.1, [-0.7, 1.6, 0.2], cut);
    drawing.update(cut, true, flow);
    let point = 1;
    for (let i = 0; i < cut.edges; i++) {
      const parent = trace.nodes[i + 1].parent;
      const start = read(branchStart, i);
      if (parent === 0) assert.deepEqual(start, read(drawing.points.attributes.position, 0));
      else {
        assert.deepEqual(start, read(branchEnd, parent - 1));
        const prior = start.clone().sub(read(control2, parent - 1));
        const tangent = read(control1, i).sub(start);
        near(tangent.distanceTo(prior.multiplyScalar(i < cut.complete ? 1 : cut.growth)), 0, 2e-7);
      }
      if (!parents.has(i + 1))
        assert.deepEqual(read(branchEnd, i), read(drawing.points.attributes.position, point++));
    }
    assert.deepEqual(drawing.points.drawRange, { start: 1, count: point - 1 });
  }
  assert.deepEqual(trace, initial);
  drawing.dispose();
});

test('a partially revealed bud couples at its moving Bézier tip', () => {
  const trace = growthTrace({
    attractors: [{ position: [0.25, 0.75, 0.1], weight: 2 }], step: 0.1, kill: 0.09,
  });
  const samples = [], flow = rotationFlow(trace, { fluid: uniform([0.5, -1, 2], samples) });
  const cut = visibleAt(trace, trace.duration - 0.35);
  const drawing = drawingGeometry(trace);
  for (let i = 0; i < 3; i++) {
    drawing.update(cut, false, flow);
    const tip = drawing.points.attributes.position.array.slice(3, 6);
    flow.advance(dt, still, cut);
    assert.deepEqual(new Float32Array(samples[i]), tip);
  }
  assert.notDeepEqual(samples[0], samples[2]);
  drawing.dispose();
});

test('each fluid reaction cancels bud drag without transferring the branch tension', () => {
  const cells = 8, drive = [1.7, -0.8, 0.2];
  const control = createFluid({ cells });
  control.step(dt, drive);
  const h = 2.5 / cells;
  for (const weight of [1, 8]) {
    const trace = pair();
    trace.nodes.pop();
    trace.votes.pop();
    trace.votes[2][0].weight = weight;
    const fluid = createFluid({ cells });
    const flow = rotationFlow(trace, { fluid });
    flow.advance(dt, drive);
    const delta = [0, 0, 0];
    // Integrate the difference from uncoupled flow over all face volumes.
    for (let i = 0; i < cells ** 3; i++) {
      const point = [0, 1, 2].map(k => (Math.floor(i / cells ** k) % cells + 0.5) * h - 1.25);
      for (let k = 0; k < 3; k++) {
        point[k] -= h / 2;
        delta[k] += h ** 3 * (fluid.sample(point, [])[k] - control.sample(point, [])[k]);
        point[k] += h / 2;
      }
    }
    const s = flow.offsets.slice(6, 9), d = Math.cbrt(weight);
    const mass = 0.08 * 3 * Math.PI * 0.035 * 0.025 * weight;
    const rate = 3.5 * d / (1 - Math.hypot(...s) / 0.2);
    assert.ok(Math.hypot(...delta) > 1e-6);
    for (let k = 0; k < 3; k++) {
      const tension = -dt * mass * rate * s[k] / (0.08 * d * d);
      const drag = mass * s[k] / dt - tension;
      near(delta[k] + drag, 0, 1e-15);
    }
    assert.ok(fluid.diagnostics().after < 1e-12);
    const prior = flow.offsets.slice();
    flow.advance(dt, drive);
    assert.notDeepEqual(flow.offsets, prior);
  }
});

test('a dense cluster shortens the exchange step and still advances the full interval', () => {
  const count = 240, trace = pair();
  trace.nodes = [trace.nodes[0], ...Array.from({ length: count }, () =>
    ({ parent: 0, position: [0.3125, 0.234375, 0.234375] }))];
  trace.votes = [[], ...Array.from({ length: count }, () => [{ weight: 1 }])];
  const fluid = createFluid(), original = fluid.exchange;
  let steps = 0, elapsed = 0;
  fluid.exchange = n => {
    const batch = original(n), apply = batch.commit;
    batch.commit = h => {
      assert.ok(h > 0 && h <= batch.limit);
      steps++;
      elapsed += h;
      apply(h);
    };
    return batch;
  };
  const flow = rotationFlow(trace, { fluid });
  flow.advance(dt, [0.2, 2, -0.5]);
  assert.ok(steps > 1);
  near(elapsed, dt, 1e-15);
  assert.ok(fluid.diagnostics().after < 1e-12);
  const first = flow.offsets.slice(3, 6);
  assert.ok(Math.hypot(...first) > 0);
  for (let i = 2; i <= count; i++) assert.deepEqual(flow.offsets.slice(3 * i, 3 * i + 3), first);
});

test('the vortex drives both buds at their own coordinates before any manual orbit', () => {
  const spin = 0.37;
  const flow = rotationFlow(pair(), { cells: 8, spin });
  assert.equal(flow.advance(dt, still, undefined, undefined, undefined, false), false);
  assert.ok(flow.offsets.every(x => x === 0));
  assert.ok(flow.advance(dt, still));
  for (const [j, y] of [[6, 0.1], [9, -0.1]]) {
    const axial = flow.offsets[j + 2];
    assert.ok(axial > 0);
    near(flow.offsets[j] / axial, -spin * y);
    near(flow.offsets[j + 1] / axial, spin * 0.2);
  }
  assert.deepEqual([...flow.offsets.slice(0, 3)], still);
  assert.ok(flow.slip > 0);
  const run = hz => {
    const flow = resonantFlow(pair(), { cells: 8, spin });
    for (let i = 0; i < hz; i++) flow.advance(1 / hz, [0.6, -0.2, 0.7], undefined, sound);
    return flow.offsets;
  };
  assert.deepEqual(run(30), run(60));
});

test('the signed current reverses the first bud impulse and zero current leaves manual input available', () => {
  const pitch = 0.37;
  const run = current => rotationFlow(pair(), { cells: 8, spin: pitch * current, axialSpeed: current });
  const positive = run(0.25), negative = run(-0.25), quiet = run(0);
  assert.equal(quiet.advance(dt, still), false);
  assert.ok(quiet.offsets.every(x => x === 0));
  assert.ok(quiet.advance(dt, [0.6, -0.2, 0.7]));
  assert.ok(quiet.slip > 0);
  for (const flow of [positive, negative]) {
    assert.equal(flow.advance(0, still), false);
    assert.equal(flow.advance(dt, still, undefined, undefined, undefined, false), false);
    assert.ok(flow.advance(dt, still));
    near(flow.offsets[6] / flow.offsets[8], -pitch * 0.1);
    near(flow.offsets[7] / flow.offsets[8], pitch * 0.2);
  }
  assert.ok(positive.offsets[8] > 0 && negative.offsets[8] < 0);
  positive.offsets.forEach((x, i) => near(x, -negative.offsets[i]));
});

test('pointer orbit pauses the fluid and only the arrow drive supplies the ramp and coast', () => {
  const canvas = Object.assign(new EventTarget(), {
    clientWidth: 800, clientHeight: 600, setPointerCapture() {},
  });
  const controller = new AbortController();
  const { releaseTime } = rotationFlow(pair());
  const draw = orbit(canvas, controller.signal, () => {}, 24, { releaseTime: () => releaseTime() });
  const tick = delta => draw({ delta, width: 800, height: 600, reduced: false });
  const event = (name, props, timeStamp) => {
    const e = Object.assign(new Event(name), props);
    if (timeStamp !== undefined) {
      Object.defineProperty(e, 'timeStamp', { value: timeStamp });
    }
    canvas.dispatchEvent(e);
  };
  const radius = tick(0).camera.position.length();
  near(Math.hypot(...tick(0.1).angularVelocity), 0);
  event('pointerdown', { isPrimary: true, button: 0, pointerId: 1, clientX: 400, clientY: 300 }, 100);
  event('pointermove', { pointerId: 1, clientX: 325, clientY: 380 }, 200);
  const drag = tick(0);
  assert.equal(drag.orbitFraction, 0, 'a redraw at the same time cannot move the drive');
  near(Math.hypot(...drag.angularVelocity), 0);
  const inspection = tick(referenceTime);
  assert.ok(inspection.paused && !inspection.running);
  assert.equal(inspection.orbitFraction, 0);
  const [x, y, z] = inspection.angularVelocity;
  assert.ok(x < 0 && y > 0 && z > 0);
  event('pointerup', { pointerId: 1, clientX: 325, clientY: 380 }, 200 + 1000 * referenceTime);
  const resumed = tick(0.05);
  assert.ok(resumed.running);
  near(Math.hypot(...resumed.angularVelocity), 0);
  event('keydown', { key: 'ArrowRight' });
  event('keydown', { key: 'ArrowUp' });
  const ramp = tick(referenceTime);
  const speed = lightSpeed / radius;
  const component = speed / Math.SQRT2;
  near(ramp.angularVelocity[1], component / 2); // Average over a linear ramp from rest.
  near(Math.hypot(ramp.angularVelocity[0], ramp.angularVelocity[2]), component / 2);
  event('keyup', { key: 'ArrowRight' });
  event('keyup', { key: 'ArrowUp' });
  const tau = releaseTime();
  near(Math.hypot(...tick(0.05).angularVelocity), tau * speed * (1 - Math.exp(-0.05 / tau)) / 0.05);
  event('keydown', { key: ' ' });
  const still = tick(0.05);
  assert.ok(still.paused);
  assert.equal(still.orbitFraction, 0);
  near(Math.hypot(...still.angularVelocity), 0);
  controller.abort();
});

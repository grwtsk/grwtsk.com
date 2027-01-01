import assert from 'node:assert/strict';
import test from 'node:test';
import { OrthographicCamera } from 'three';
import { dragCoefficient, referenceDiameter, referenceMass, referenceRate } from '../src/colonization/dynamics.js';
import { rotationFlow } from '../src/colonization/flow.js';
import { createSphereFlow } from '../src/colonization/sphere-flow.js';
import { budResponse } from '../src/colonization/bud-spectrum.js';
import { createFluid } from '../src/colonization/fluid.js';
import { drawingGeometry } from '../src/colonization/render.js';
import { visibleAt } from '../src/colonization/trace.js';

const dt = 1 / 60, still = [0, 0, 0];
const near = (a, b, tolerance = 1e-13) => assert.ok(Math.abs(a - b) < tolerance, a + ' vs ' + b);

function pair() {
  const nodes = [[0, -0.5, 0], [-0.2, 0, 0], [0.2, 0, 0]].map((position, i) =>
    ({ position, parent: i ? 0 : -1, birth: i ? 1 : 0 }));
  const limbs = nodes.slice(1).map(({ position }) => ({ start: nodes[0].position, end: position, birth: 1 }));
  return { nodes, limbs, roots: 1, targets: [], weightUnit: 1, duration: 1,
    votes: [[], [{ weight: 1 }], [{ weight: 8 }]] };
}

test('a static gravitational potential changes pressure without accelerating the incompressible fluid', () => {
  const fluid = createFluid({ cells: 8, gravityStrength: 1 });
  const field = fluid.gravity;
  field.begin();
  field.deposit(0.13, 0.28, -0.15, referenceMass);
  field.solve();
  const rms = Math.sqrt(field.potential.reduce((sum, p) => sum + p * p, 0) / field.potential.length);
  assert.ok(rms > 0);
  for (let i = 0; i < 3; i++) {
    fluid.step(dt, still);
    const state = fluid.diagnostics();
    near(state.rmsPressure, rms);
    near(state.rmsProjectionPressure, 0);
    near(state.after, 0);
    near(state.energy, 0);
  }
});

test('with no imposed current or stirring only gravity can set the coupled system in motion', () => {
  const trace = { ...pair(), quantizedMass: true }, cut = visibleAt(trace, 1);
  for (const gravityStrength of [0, 1]) {
    const flow = rotationFlow(trace, { cells: 8, gravityStrength });
    for (let frame = 0; frame < 12; frame++) flow.advance(dt, undefined, cut);
    if (!gravityStrength) {
      assert.ok(flow.offsets.every(x => x === 0));
      assert.equal(flow.slip, 0);
    } else {
      assert.ok(flow.offsets[3] > 0 && flow.offsets[6] < 0);
      assert.ok(flow.slip > 0);
    }
  }
});

test('unequal buds attract from rest and only their drag impulse enters the fluid', () => {
  const trace = pair(), cut = visibleAt(trace, 1);
  const fluid = createFluid({ cells: 8, gravityStrength: 1 });
  const exchange = fluid.exchange, impulses = [];
  fluid.exchange = n => {
    const batch = exchange(n), react = batch.react;
    batch.react = (slot, impulse) => {
      impulses[slot] = [...impulse];
      react(slot, impulse);
    };
    return batch;
  };
  const flow = rotationFlow(trace, { fluid });
  const field = flow.gravityAt(cut);
  near(field.mass, 9 * referenceMass);
  const g = trace.nodes.slice(1).map(({ position }) => field.sample(...position, []));
  assert.ok(g[0][0] > 0 && g[1][0] < 0);
  assert.ok(flow.advance(dt, still, cut));
  assert.ok(flow.offsets[3] > 0 && flow.offsets[6] < 0);
  const displaced = Math.PI * referenceDiameter ** 3 / 6;
  for (const [b, d] of [1, 2].entries()) {
    const drag = dragCoefficient(fluid.viscosity) * d;
    const s = flow.offsets.slice(3 * (b + 1), 3 * (b + 2));
    const stiffness = drag * referenceRate * d / (1 - Math.hypot(...s) / 0.2);
    for (let k = 0; k < 3; k++) {
      // At rest the input velocity vanishes. Recover the implicit
      // first-step forces from the terminal displacement alone.
      const v = s[k] / dt;
      near(impulses[b][k], -dt * drag * v, 1e-16);
      const net = (referenceMass - displaced) * d ** 3 * g[b][k] - drag * v - stiffness * s[k];
      near(referenceMass * d ** 3 * v, dt * net, 1e-16);
    }
  }
  const state = fluid.diagnostics();
  assert.ok(state.energy > 0);
  assert.ok(state.after < 1e-12);
});

// Away from the periodic seam the first moment recovers the deposited
// center of mass independently of the interpolation code.
function centerOfMass(field) {
  const center = [0, 0, 0];
  for (const [i, density] of field.density.entries()) {
    for (let k = 0; k < 3; k++) {
      const cell = Math.floor(i / field.cells ** k) % field.cells;
      const x = (cell + 0.5) * field.spacing - field.width / 2;
      center[k] += density * field.spacing ** 3 * x / field.mass;
    }
  }
  return center;
}

test('the mass distribution follows the growing and moving cubic tip and clears on rewind', t => {
  const trace = pair();
  trace.nodes.pop();
  trace.votes.pop();
  trace.limbs.pop();
  trace.weightUnit = 0.5;
  Object.assign(trace.limbs[0], { control1: [0.3, -0.3, 0.2], control2: [0.1, 0.1, 0.1] });
  const flow = rotationFlow(trace, { cells: 8, gravityStrength: 1 });
  const drawing = drawingGeometry(trace);
  t.after(drawing.dispose);
  function read(time) {
    const cut = visibleAt(trace, time);
    const field = flow.gravityAt(cut);
    drawing.update(cut, true, flow);
    near(field.mass, 2 * referenceMass * (cut.complete ? 1 : cut.growth));
    const center = centerOfMass(field);
    const tip = drawing.points.attributes.position.array.slice(3, 6);
    assert.deepEqual(Float32Array.from(center), tip);
    return center;
  }
  const initial = read(0.35);
  flow.advance(0.1, [0.9, 0.3, 0.5], visibleAt(trace, 0.35));
  assert.notDeepEqual(read(0.35), initial);
  read(1);
  const empty = flow.gravityAt(visibleAt(trace, 0));
  assert.equal(empty.mass, 0);
  assert.ok(empty.potential.every(v => v === 0));
  assert.ok(empty.acceleration.every(axis => axis.every(v => v === 0)));
  // A caller can supply a growth cut without a clock, then ask for the full field.
  assert.equal(flow.gravityAt({ complete: 0, edges: 0, growth: 0 }).mass, 0);
  near(flow.gravityAt().mass, 2 * referenceMass);
});

test('disk changes update the growing cubic, drag, mass and delayed metric together', t => {
  const trace = pair();
  trace.nodes.pop();
  trace.votes.pop();
  trace.limbs.pop();
  Object.assign(trace.limbs[0], { control1: [0.2, -0.3, 0.2], control2: [0.1, 0.1, 0.1] });
  const cut = visibleAt(trace, 0.6), fluid = createFluid({ cells: 8, gravityStrength: 1 });
  const exchange = fluid.exchange, samples = [];
  fluid.exchange = n => {
    const batch = exchange(n), place = batch.place;
    batch.place = (i, p, drag) => { samples.push([...p]); place(i, p, drag); };
    return batch;
  };
  const flow = rotationFlow(trace, { fluid, responses: () => Float64Array.of(0, 1) });
  const drawing = drawingGeometry(trace);
  t.after(drawing.dispose);
  const raw = flow.gravityAt(cut), metric = flow.opticalField(cut);
  const start = raw.potential.slice();
  function read() {
    flow.gravityAt(cut);
    drawing.update(cut, true, flow);
    const center = centerOfMass(raw);
    assert.deepEqual(Float32Array.from(center), drawing.points.attributes.position.array.slice(3, 6));
    return center;
  }
  let direction = 1;
  const disk = (x, y, z, out, j) => {
    out[j] = -direction * y;
    out[j + 1] = direction * x;
    out[j + 2] = 0;
  };
  flow.setDisk(disk);
  const first = read();
  assert.notDeepEqual(raw.potential, start);
  direction = -1;
  flow.setDisk(disk);
  const second = read(), source = raw.potential.slice();
  assert.notDeepEqual(second, first);
  metric.potential.forEach((x, i) => near(x, start[i]));
  flow.advance(dt, [0.2, 1.2, 0.1], cut);
  samples[0].forEach((x, k) => near(x, second[k]));
  metric.potential.forEach((x, i) => near(x, source[i]));
  const moved = read();
  assert.notDeepEqual(moved, second);
  flow.stop();
  assert.notDeepEqual(read(), moved);
  metric.potential.forEach((x, i) => near(x, source[i]));
});

test('bent positions control picking and circle contact while physical tips stay in place', t => {
  const trace = pair(), cut = visibleAt(trace, 1);
  // Scale the pair to a field comparable to the full forest.
  const flow = rotationFlow(trace, { gravityStrength: 100 });
  const drawing = drawingGeometry(trace);
  t.after(drawing.dispose);
  const { projection } = drawing, camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  // Put the left bud exactly on the left edge of the circle.
  camera.position.set(-0.07, 0, 3);
  camera.updateMatrixWorld();
  function project(field) {
    projection.frame(8192, 8192, camera, 4096, field, 0.13 * 4096);
    drawing.update(cut, true, flow);
    return { ...projection.visible().find(d => d.node === 1) };
  }
  const before = project();
  assert.ok(drawing.contacts.has(before.i));
  const positions = drawing.points.attributes.position.array.slice();
  const after = project(flow.gravityAt(cut));
  assert.ok(after.x < before.x - after.radius);
  assert.ok(!drawing.contacts.has(after.i));
  assert.equal(projection.pick(before.x, before.y), undefined);
  assert.equal(projection.pick(after.x, after.y), after.node);
  assert.deepEqual(drawing.points.attributes.position.array, positions);
  assert.deepEqual(project(), before);
});

test('gravity and the projected flow stay bounded and agree at 30 and 60 frames per second', () => {
  function simulate(hz) {
    const trace = pair(), cut = visibleAt(trace, 1);
    const fluid = createFluid({ cells: 8, gravityStrength: 1 });
    const flow = rotationFlow(trace, { fluid });
    for (let f = 0; f < hz; f++) {
      flow.advance(1 / hz, f < hz / 2 ? [0.5, -0.7, 0.3] : still, cut);
      flow.gravityAt(cut);
      const state = fluid.diagnostics();
      assert.ok(Number.isFinite(state.energy) && state.after < 1e-12);
      for (const j of [3, 6]) assert.ok(Math.hypot(...flow.offsets.slice(j, j + 3)) < 0.2);
      assert.deepEqual([...flow.offsets.slice(0, 3)], still);
    }
    return [flow.offsets, fluid.gravity.potential, fluid.sample([0, 0, 0], [])];
  }
  assert.deepEqual(simulate(30), simulate(60));
});

test('bud mass eases into the metric used for both the lens and root motion, only on simulation steps', () => {
  const trace = pair(), empty = visibleAt(trace, 0), full = visibleAt(trace, 1);
  const curve = budResponse([14, 14.5, 23, 30, 32, 40, 41, 44]);
  const marks = [{ x: 1, y: 0, sumX: 1, sumY: 0, count: 1 }];
  const fluid = createFluid({ cells: 8, gravityStrength: 1, spin: 0.2, axialSpeed: 0 });
  const flow = rotationFlow(trace, { fluid, responses: () => curve, marks });
  const r = 0.35;
  flow.setSphere(r);
  const metric = flow.opticalField(empty);
  const raw = flow.gravityAt(full);
  assert.equal(metric.mass, 0);
  near(raw.mass, 9 * referenceMass);
  const initial = raw.potential.slice();
  const angle = () => Math.atan2(flow.offsets[1] + trace.nodes[0].position[1], flow.offsets[0]);
  flow.advance(dt, still, full);
  const portion = curve[1];
  assert.ok(portion > 0 && portion < 1);
  const snapshot = metric.potential.slice();
  snapshot.forEach((value, i) => near(value, portion * initial[i]));
  const expected = createSphereFlow(marks), plain = createSphereFlow(marks);
  const bent = expected.at(r), flat = plain.at(r);
  expected.advance(dt, fluid, metric.rate);
  plain.advance(dt, fluid);
  near(angle(), Math.atan2(bent[1], bent[0]));
  assert.ok(Math.abs(angle() - Math.atan2(flat[1], flat[0])) > 1e-12);
  const paused = angle();
  const geometry = flow.offsets.slice();
  flow.stop();
  assert.equal(fluid.diagnostics().energy, 0);
  flow.setSphere(r);
  flow.advance(0, still, full);
  assert.deepEqual(flow.offsets, geometry);
  assert.equal(flow.opticalField(full), metric);
  assert.deepEqual(metric.potential, snapshot);
  near(angle(), paused);
  assert.equal(flow.gravityAt(empty).mass, 0);
  assert.ok(metric.mass > 0);
  flow.advance(curve.length * dt, still, empty);
  assert.equal(metric.mass, 0);
});

test('swapping local spectra changes the projected vortex without changing the initial force field', () => {
  const trace = pair(), cut = visibleAt(trace, 1);
  trace.votes[2][0].weight = 1;
  const peaks = budResponse([18, 18 + 2 * Math.PI]);
  const nulls = budResponse([18, 18 + Math.PI]);
  function run(reverse) {
    const fluid = createFluid({ gravityStrength: 1, spin: 0.2, axialSpeed: 0.5 });
    const responses = votes => (votes === trace.votes[1]) !== reverse ? peaks : nulls;
    const flow = rotationFlow(trace, { fluid, responses });
    const field = flow.opticalField(cut), left = trace.nodes[1].position;
    const initial = flow.gravityAt(cut).potential.slice();
    const lapse = field.lapse(...left);
    const mass = field.mass;
    flow.advance(dt, still, cut);
    const velocity = fluid.sample([0.27, 0.12, 0.08], []);
    assert.ok(fluid.diagnostics().after < 1e-12);
    return { initial, lapse, mass, velocity };
  }
  const a = run(false), b = run(true);
  assert.deepEqual(a.initial, b.initial);
  near(a.mass, b.mass);
  assert.ok(a.lapse < b.lapse);
  assert.ok(a.velocity.some((v, k) => Math.abs(v - b.velocity[k]) > 1e-12));
});

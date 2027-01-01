import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Vector3 } from 'three';
import { createContacts, phaseVelocities, softening } from '../src/colonization/accretion.js';
import { gravityStrength, referenceDiameter, referenceMass } from '../src/colonization/dynamics.js';
import { rotationFlow } from '../src/colonization/flow.js';
import { createMutualGravity } from '../src/colonization/mutual-gravity.js';
import { treeField } from '../src/colonization/field.js';
import { branchSignals } from '../src/colonization/signals.js';
import { spatialTrace } from '../src/colonization/spatial.js';
import { growthTrace, visibleAt } from '../src/colonization/trace.js';
import { budResponses } from '../src/colonization/bud-spectrum.js';
import local from '../.generated/bud-responses.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-10, a + ' differs from ' + b);

function cloud(points) {
  const positions = [[0, -0.5, 0], ...points];
  const nodes = positions.map((position, i) => ({ position, parent: i ? 0 : -1, birth: i ? 1 : 0 }));
  const limbs = nodes.slice(1).map(({ position }) => ({ start: positions[0], end: position, birth: 1 }));
  return { nodes, limbs, roots: 1, targets: [], weightUnit: 1, duration: 1, quantizedMass: true,
    votes: [[], ...points.map(() => [{ weight: 1 }])] };
}

test('gravity alone releases a symmetric pair from rest, without a spring limit or spontaneous spin', () => {
  const trace = cloud([[-0.36, 0, 0], [0.36, 0, 0]]);
  const free = rotationFlow(trace, { cells: 8, gravityStrength: 250, freeFall: true });
  const still = rotationFlow(trace, { cells: 8, gravityStrength: 0, freeFall: true });
  for (let frame = 0; frame < 85; frame++) {
    free.advance(1 / 60);
    still.advance(1 / 60);
    const p = free.offsets;
    near(p[3], -p[6]);
    for (const j of [4, 5, 7, 8]) near(p[j], 0);
  }
  assert.ok(still.offsets.every(v => v === 0));
  assert.ok(free.offsets[3] > 0.3, 'the buds can leave their original neighborhoods');
  const separation = 0.72 - 2 * free.offsets[3];
  assert.ok(separation > 0.95 * referenceDiameter && separation <= referenceDiameter);
  assert.ok(free.slip > 0);
});

test('an off-axis third bud torques the inner pair and reversing the asymmetry reverses its turn', () => {
  function swing(y) {
    const trace = cloud([[-0.2, 0, 0], [0.2, 0, 0], [0.35, y, 0]]);
    const flow = rotationFlow(trace, { cells: 8, gravityStrength: 15, freeFall: true });
    for (let frame = 0; frame < 6; frame++) flow.advance(1 / 60);
    const p = flow.offsets;
    for (const j of [5, 8, 11]) near(p[j], 0);
    return p[7] - p[4];
  }
  const turn = swing(0.28);
  assert.ok(turn > 1e-5);
  near(turn, -swing(-0.28));
});

test('the live model refuses imposed rotations, prediction impulses, and shape maps', () => {
  const trace = cloud([[0, 0, 0]]);
  const options = { cells: 8, freeFall: true, gravityStrength: 1 };
  assert.throws(() => rotationFlow(trace, { ...options, spin: 1 }), /current/);
  const flow = rotationFlow(trace, options);
  assert.throws(() => flow.advance(0.01, [0, 0, 1]), /drive/);
  assert.throws(() => flow.advance(0.01, undefined, undefined, undefined, { node: 1, strength: 1 }), /drive/);
  assert.throws(() => flow.setDisk(() => {}), /deformation/);
});

test('contacts dissipate only closing motion while preserving momentum and tangential travel', () => {
  const distance = 1.5 * referenceDiameter;
  const positions = [[-distance / 2, 0, 0], [distance / 2, 0, 0]];
  const resolve = createContacts([0, 1], positions.map(position => ({ position })));
  function encounter(v) {
    const velocity = Float64Array.from(v);
    resolve(positions.flat(), [1, 8], [1, 2], [1, 1], [1, 1], velocity, 2, 1 / 60);
    return [...velocity];
  }
  const incoming = [1, 0.7, -0.9, -0.25, -0.8, 0.4];
  const after = encounter(incoming);
  near(after[0], after[3]);
  near(after[0] + 8 * after[3], incoming[0] + 8 * incoming[3]);
  for (const j of [1, 2, 4, 5]) near(incoming[j], after[j]);
  assert.ok(after[0] ** 2 + 8 * after[3] ** 2 < incoming[0] ** 2 + 8 * incoming[3] ** 2);
  const outgoing = incoming.map(x => -x);
  assert.deepEqual(encounter(outgoing), outgoing);
});

test('the phase current sets only an initial angular momentum about the mass center', () => {
  const trace = cloud([[-0.36, 0.1, 0], [0.36, 0, 0.1], [0, 0.3, -0.2], [0.1, -0.2, 0.15]]);
  const buds = [1, 2, 3, 4], masses = [1, 2, 3, 4];
  const phases = buds.map((prime, i) => {
    trace.votes[prime][0].label = prime;
    const x = Math.cos(i), y = Math.sin(i);
    return { prime, x, y, sumX: x, sumY: y, count: 1 };
  });
  const solve = createMutualGravity(4, 1, softening);
  const start = (current, marks = phases) => phaseVelocities(trace, buds, masses, marks, current, solve);
  const initial = start(0.4), reversed = start(-0.4);
  const shifted = start(0.4, phases.map(({ prime, x, y }) => ({ prime, x: -y, y: x })));
  initial.forEach((v, i) => {
    near(v, -reversed[i]);
    near(v, shifted[i]);
  });
  assert.ok(start(0).every(v => v === 0));
  assert.ok(start(0.4, phases.map(({ prime }) => ({ prime, x: 1, y: 0 }))).every(v => v === 0));
  const xyz = buds.flatMap(i => trace.nodes[i].position);
  const g = solve(xyz, masses, 4, new Float64Array(12));
  const net = new Vector3();
  let virial = 0, twiceKinetic = 0;
  for (const [b, i] of buds.entries()) {
    const v = new Vector3().fromArray(initial, 3 * i);
    const x = new Vector3().fromArray(xyz, 3 * b);
    net.addScaledVector(v, masses[b]);
    twiceKinetic += masses[b] * v.lengthSq();
    virial -= masses[b] * x.dot(new Vector3().fromArray(g, 3 * b));
  }
  near(net.length(), 0);
  near(twiceKinetic / virial, 0.4);
  const flow = rotationFlow(trace, { cells: 8, freeFall: true, gravityStrength: 1, marks: phases, phaseCurrent: 0.4 });
  assert.ok(flow.offsets.every(x => x === 0), 'initial spin must not reposition any bud');
  flow.stop();
  flow.advance(1e-5);
  assert.ok(flow.offsets.every(x => Math.abs(x) < 1e-9), 'a stopped bud must not be spun up again');
});

test('the live cloud flattens, circulates and accretes without specifying a disk plane', () => {
  const state = JSON.parse(readFileSync(new URL('../.generated/colony.json', import.meta.url)));
  const trace = spatialTrace(growthTrace(treeField(state))), signals = branchSignals(trace);
  const flow = rotationFlow(trace, { freeFall: true, gravityStrength, marks: state.vortex.roots,
    phaseCurrent: state.vortex.zeros.current, responses: budResponses(state.primes, local) });
  flow.setSphere(0.46);
  function frame(n) {
    const t = n / (60 * 12);
    const cut = visibleAt(trace, trace.duration * (0.74 + 0.26 * t * t * (3 - 2 * t)));
    if (n) flow.advance(1 / 60, undefined, cut);
    flow.opticalField(cut);
    return cut;
  }
  const start = frame(0);
  for (let f = 1; f < 120; f++) frame(f);
  const before = flow.offsets.slice(), end = frame(120);
  // Compare the same cohort throughout. Infer the axis from the measured
  // angular momentum, independent of how the initial velocities were set.
  const bodies = [];
  const center = new Vector3(), drift = new Vector3(), axis = new Vector3();
  let total = 0;
  for (const i of trace.buds.keys()) {
    if (i >= trace.roots + Math.min(start.complete, end.complete)) continue;
    const m = referenceMass * signals[i].weight / trace.weightUnit;
    const origin = new Vector3().fromArray(trace.nodes[i].position);
    const delta = new Vector3().fromArray(flow.offsets, 3 * i);
    const x = origin.clone().add(delta), v = delta.sub(new Vector3().fromArray(before, 3 * i)).multiplyScalar(60);
    bodies.push({ origin, x, v, m });
    center.addScaledVector(x, m);
    drift.addScaledVector(v, m);
    total += m;
  }
  center.divideScalar(total);
  drift.divideScalar(total);
  for (const { x, v, m } of bodies) axis.addScaledVector(new Vector3().crossVectors(x.sub(center), v.sub(drift)), m);
  axis.normalize();
  let height = 0, planar = 0, inside = 0, initialInside = 0, orbital = 0, kinetic = 0;
  for (const { origin, x, v, m } of bodies) {
    const tangent = new Vector3().crossVectors(axis, x);
    height += m * x.dot(axis) ** 2;
    planar += m * tangent.lengthSq() / 2;
    kinetic += m * v.lengthSq();
    orbital += m * v.dot(tangent.normalize()) ** 2;
    if (origin.length() < 0.15) initialInside += m;
    if (x.length() < 0.15) inside += m;
  }
  assert.ok(Math.sqrt(height / planar) < 0.45, 'mass-weighted thickness must decrease');
  assert.ok(orbital / kinetic > 0.65, 'azimuthal motion must dominate radial infall');
  assert.ok(inside - initialInside > 0.2 * total, 'mass must accumulate in the core');
});

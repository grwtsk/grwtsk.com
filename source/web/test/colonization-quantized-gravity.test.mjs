import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { budVolume, displacedMass, dragCoefficient, fluidStep, lightSpeed, referenceDiameter,
  referenceMass, referenceRate, referenceTime, referenceViscosity, transportBud } from '../src/colonization/dynamics.js';
import { createGravity, gravityWindow } from '../src/colonization/gravity.js';
import { poisson, width } from '../src/colonization/poisson.js';
import { rotationFlow } from '../src/colonization/flow.js';
import { drawingGeometry } from '../src/colonization/render.js';
import { bankField } from '../src/colonization/field.js';
import { spatialTrace } from '../src/colonization/spatial.js';
import { growthTrace, visibleAt } from '../src/colonization/trace.js';
import { budResponses } from '../src/colonization/bud-spectrum.js';
import curves from '../.generated/bud-responses.js';

const near = (a, b, tol = 1e-12) => assert.ok(Math.abs(a - b) < tol, a + ' vs ' + b);
const rest = [0, 0, 0];

function pair() {
  const nodes = [[0, -0.5, 0], [-0.2, 0, 0], [0.2, 0, 0]].map((position, i) =>
    ({ position, parent: i ? 0 : -1, birth: i ? 1 : 0 }));
  const limbs = nodes.slice(1).map(({ position }) => ({ start: nodes[0].position, end: position, birth: 1 }));
  return { nodes, limbs, roots: 1, targets: [], weightUnit: 2, duration: 1, quantizedMass: true,
    votes: [[], [{ weight: 3 }], [{ weight: 7 }]] };
}

test('each occupied pair contributes the same mass to the orbit, source, size and release time', t => {
  const trace = pair(), flow = rotationFlow(trace, { gravityStrength: 1 });
  const drawing = drawingGeometry(trace);
  t.after(drawing.dispose);
  const unit = referenceMass / trace.weightUnit;
  for (const [growth, counts] of [[1, [3, 7]], [0.4, [2, 3]], [0.1, [1, 1]], [0, [0, 0]]]) {
    const cut = { complete: 0, edges: 2, growth, time: growth };
    const field = flow.gravityAt(cut);
    near(field.mass, (counts[0] + counts[1]) * unit);
    drawing.update(cut, true, flow);
    let inertia = 0, drag = 0;
    for (const [i, count] of counts.entries()) {
      const mass = flow.readOrbit(i + 1, []);
      near(mass, count * unit);
      const d = Math.cbrt(count / trace.weightUnit);
      near(drawing.points.attributes.diameter.getX(i + 1), 1.5 * d, 2e-7);
      inertia += mass;
      drag += dragCoefficient(referenceViscosity) * d;
    }
    near(flow.releaseTime(cut), drag ? inertia / drag : referenceTime);
  }
  assert.throws(() => budVolume(trace, 1.3), RangeError);
  assert.throws(() => budVolume(trace, 2 ** 53), RangeError);
  assert.throws(() => budVolume(trace, 1, -0.1), RangeError);
  assert.throws(() => budVolume(trace, 0), RangeError);
});

test('dual levels exchange the two smoothing lengths and preserve each lattice eigenspace', () => {
  const filter = gravityWindow(), left = gravityWindow(0.025, 3), right = gravityWindow(0.025, 1 / 3);
  assert.equal(filter(0), 1);
  for (const invalid of [-1, 0, Infinity, NaN]) assert.throws(() => gravityWindow(1, invalid), RangeError);
  const n = 8, h = width / n, solve = poisson(n, h, filter);
  for (const k of [1, 2, 3, 4]) {
    const theta = 2 * Math.PI * k / n, lambda = 4 * (Math.sin(theta / 2) / h) ** 2;
    const gain = 1 / ((1 + (referenceDiameter / 2) ** 2 * lambda) *
      (1 + referenceTime * referenceViscosity * lambda));
    near(filter(lambda), gain);
    near(left(lambda), right(lambda));
    assert.ok(gain > 0 && gain < 1);
    const mode = Float64Array.from({ length: n ** 3 }, (_, i) =>
      Math.cos(theta * (i % n)) + 2 * Math.sin(theta * (Math.floor(i / n) % n))
        - Math.cos(theta * Math.floor(i / (n * n))));
    const phi = mode.slice();
    solve(phi);
    phi.forEach((p, i) => near(p, -gain * mode[i] / lambda));
  }
});

test('the filtered force is reciprocal, with zero self-force even across a periodic seam', () => {
  const n = 9, field = createGravity(n, 1, poisson(n, width / n, gravityWindow()));
  const a = [1.19, 0.135, -0.3], b = [-1.06, 0.135, -0.3];
  field.deposit(...a, 0.2);
  field.solve();
  near(Math.hypot(...field.sample(...a, [])), 0);
  field.deposit(...b, 0.5);
  field.solve();
  const x = field.sample(...a, []), y = field.sample(...b, []);
  assert.ok(x[0] > 0 && y[0] < 0);
  for (let k = 0; k < 3; k++) near(0.2 * x[k] + 0.5 * y[k], 0);
});

test('the bud connection rotates a transverse velocity without work and leaves radial motion alone', () => {
  const v = [0, 3, 4, 0], g = [0, 0, 2], beta2 = 1.04;
  transportBud(v, 1, g, fluidStep, beta2);
  near(Math.hypot(...v), 5);
  const angle = 2 * Math.atan(fluidStep * 5 / (beta2 * lightSpeed ** 2));
  near(v[3], 5 * Math.sin(angle));
  near(v[1], 3 * Math.cos(angle));
  near(v[2], 4 * Math.cos(angle));
  const radial = [0, 0, -4];
  transportBud(radial, 0, g, fluidStep, beta2);
  assert.deepEqual(radial, [0, 0, -4]);
});

test('the proper-time impulse obeys the local drag, buoyancy and elastic force balance', () => {
  const trace = pair();
  const flow = rotationFlow(trace, { gravityStrength: 40, responses: () => [0, 1] });
  const field = flow.gravityAt(), metric = flow.opticalField();
  const p = trace.nodes[1].position, a = field.sample(...p, []);
  const tensor = metric.tensor(...p, []), beta = Math.sqrt(tensor[1]), dt = fluidStep * metric.lapse(...p);
  const m = flow.readOrbit(1, []), d = Math.cbrt(m / referenceMass);
  const drag = dragCoefficient(referenceViscosity) * d;
  assert.ok(beta > 1 && dt < fluidStep);
  flow.advance(fluidStep, rest);
  const s = flow.offsets.slice(3, 6).map(x => beta * x);
  const stiffness = drag * referenceRate * d / (1 - Math.hypot(...s) / 0.2);
  for (let k = 0; k < 3; k++) {
    const v = s[k] / dt;
    near(m * v, dt * ((m - displacedMass * d ** 3) * a[k] / beta - drag * v - stiffness * s[k]), 1e-16);
  }
});

test('the public forest uses one filtered kernel for instantaneous gravity and its delayed metric', () => {
  const state = JSON.parse(readFileSync(new URL('../.generated/colony.json', import.meta.url)));
  const field = bankField(state), trace = spatialTrace(growthTrace(field));
  const cut = visibleAt(trace, trace.duration);
  const options = { gravityStrength: 1, responses: budResponses(state.primes, curves),
    spin: field.spin, axialSpeed: field.axialSpeed };
  const flow = rotationFlow(trace, options);
  const baseline = rotationFlow(trace, { ...options, gravityFilter: null });
  const raw = flow.gravityAt(cut), metric = flow.opticalField(cut);
  const plain = baseline.gravityAt(cut), unfiltered = baseline.opticalField(cut);
  assert.deepEqual(raw.density, plain.density);
  const count = [...trace.buds.keys()].reduce((sum, i) =>
    sum + trace.votes[i].reduce((n, vote) => n + vote.weight, 0), 0);
  near(raw.mass, count * referenceMass / trace.weightUnit);
  for (const [a, b] of [[raw, plain], [metric, unfiltered]]) {
    const energy = f => f.potential.reduce((sum, p) => sum + p * p, 0);
    assert.ok(energy(a) > 0 && energy(a) < energy(b));
  }
  flow.advance(fluidStep, rest, cut);
  baseline.advance(fluidStep, rest, cut);
  assert.ok(flow.offsets.every(Number.isFinite));
  assert.ok(flow.offsets.some((v, i) => Math.abs(v - baseline.offsets[i]) > 1e-9));
});

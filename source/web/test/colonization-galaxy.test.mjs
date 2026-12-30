import assert from 'node:assert/strict';
import test from 'node:test';
import { createGalaxy } from '../src/colonization/galaxy.js';
import { budResponse } from '../src/colonization/bud-spectrum.js';
import { fluidStep, referenceDiameter } from '../src/colonization/dynamics.js';

const near = (a, b, tol = 1e-10) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);
const radius = 0.4, core = referenceDiameter / radius;
const turn = 2 * Math.PI, span = Math.log1p(1 / core ** 2) / 2;
const spacing = turn / span;
const polar = (r, angle) => [r * Math.cos(angle), r * Math.sin(angle), 0];

// A complete log-polar sampling of a known input wave, with no
// direction, multiplicity or winding passed to the disk solver.
function ring(m, p = 0, mass = 1, delay = 1) {
  const samples = [];
  for (let j = 0; j < 12; j++) {
    const u = -span * (j + 0.5) / 12;
    const r = Math.sqrt((1 + core * core) * Math.exp(2 * u) - core * core);
    for (let k = 0; k < 24; k++) {
      const theta = turn * k / 24;
      const phase = m * theta + p * u;
      samples.push({ position: polar(r, theta), u, mass, delay, phase });
    }
  }
  return samples;
}

function fixture(samples, omega = () => 0, maxOrder = 8.5) {
  const nodes = [{ parent: -1 }, ...samples.map(({ position }) => ({ position, parent: 0 }))];
  const votes = [[], ...samples.map(({ phase, delay }) => {
    const curve = new Float64Array(delay + 1);
    curve[delay] = 1;
    return { curve, phase: polar(1, phase) };
  })];
  const trace = { nodes, roots: 1, votes };
  const phases = new Map(votes.slice(1).map(v => [v.curve, v.phase]));
  const galaxy = createGalaxy(trace, v => v.curve, curve => phases.get(curve));
  const flow = {
    gridSpacing: Math.PI * radius / maxOrder,
    readOrbit(i, out, cut) {
      const sample = samples[i - 1], [x, y] = sample.position;
      const rate = omega(sample) * (1 + referenceDiameter ** 2 / (x * x + y * y));
      out.set([x, y, 0, -y * rate, x * rate, 0]);
      return i > cut ? 0 : sample.mass;
    },
  };
  return (beta = 1, dt = 0, cut = samples.length) => galaxy.update(beta, radius, flow, cut, dt);
}

function point(disk, r, angle = 0, z = 0) {
  const out = [];
  disk.map(r * Math.cos(angle), r * Math.sin(angle), z, out, 0);
  return out;
}
const length = ([x, y]) => Math.hypot(x, y);
const angle = ([x, y], [u, v]) => Math.atan2(x * v - y * u, x * u + y * v);

test('recover one, three and five arms with either sign of logarithmic winding', () => {
  for (const m of [1, 3, 5]) for (const p of [-spacing, 0, spacing]) {
    const disk = fixture(ring(m, p))();
    assert.equal(disk.arms, m);
    near(disk.winding, -p / m);
    // Count actual concentrations on a ring, including near the wrap.
    let total = 0, peaks = 0;
    const at = a => point(disk, 1, a);
    for (let j = 0; j < 360; j++) {
      const a = turn * j / 360, da = turn / 360;
      const spread = angle(at(a), at(a + da));
      assert.ok(spread > 0);
      near(length(at(a)), radius);
      total += spread;
      if (angle(at(a), at(a - da)) > -da && angle(at(a), at(a - 2 * da)) - angle(at(a), at(a - da)) <= -da) peaks++;
    }
    assert.equal(peaks, m);
    near(total, turn);
  }
});

test('revealed mass selects the coherent order independently of birth order or interior joints', () => {
  const a = ring(3, spacing), b = ring(5, -spacing, 2);
  const run = fixture([...a, ...b]);
  assert.equal(run(1, 0, a.length).arms, 3);
  assert.equal(run(1, 1).arms, 5);
  assert.equal(fixture([...b, ...a].reverse())().arms, 5);
  for (const sample of b) sample.mass = 0.5;
  assert.equal(run(1, 1).arms, 3);
  for (const sample of a) sample.mass = 0;
  assert.equal(run(1, 1).arms, 5);
  assert.equal(run(1, 1, 0).arms, 0);
  assert.equal(fixture(a)().arms, 0);
});

test('local shear and the actual spacing delays determine pitch and handedness', () => {
  const shear = spacing / (3 * 8 * fluidStep);
  for (const sign of [-1, 1]) {
    for (const delay of [0, 8, 16]) {
      const run = fixture(ring(3, 0, 1, delay || 1), s => sign * shear * s.u * Number(delay > 0));
      const disk = run();
      assert.equal(disk.arms, 3);
      near(disk.winding, sign * delay * spacing / (8 * 3));
    }
  }
  // A sub-bin shear must move the peak continuously too.
  const small = fixture(ring(3, 0, 1, 8), s => 0.1 * shear * s.u)();
  assert.ok(small.winding > 0 && small.winding < spacing / 6);
});

test('spacing and vortex phase cancellation can change which order wins at fixed resolution', () => {
  const a = ring(3, 0, 1.2);
  const b = ring(4);
  const samples = [...a, ...b];
  const omega = Math.PI / (3 * 8 * fluidStep);
  assert.equal(fixture(samples, () => omega)().arms, 3);
  for (let i = 0; i < a.length; i += 2) a[i].delay += 8;
  assert.equal(fixture(samples)().arms, 3);
  assert.equal(fixture(samples, () => omega)().arms, 4);
});

test('no unresolved order, absent spectrum or canceled signal imposes a default pattern', () => {
  const samples = [...ring(3), ...ring(6, 0, 2)];
  assert.equal(fixture(samples)().arms, 6);
  assert.equal(fixture(samples, () => 0, 5.99)().arms, 3);
  const nodes = [{ parent: -1 }, { parent: 0, position: [0.5, 0, 0] }];
  const flow = { gridSpacing: 0.2, readOrbit: () => 1 };
  for (const response of [undefined, () => budResponse([20, 20 + Math.PI])]) {
    const disk = createGalaxy({ nodes, roots: 1, votes: [[], []] }, response).update(1, radius, flow, 1, 0);
    assert.equal(disk.arms, 0);
    near(angle(point(disk, 1), point(disk, 1, 0.3)), 0.3);
  }
});

test('rest, compression, finite axial core and signed fluid rotation survive frame subdivision', () => {
  const samples = ring(3, spacing);
  for (const steps of [1, 60, 120]) {
    const run = fixture(samples, () => 0.3);
    const start = run(0);
    assert.equal(start.map, undefined);
    let previous = 1;
    for (const beta of [1e-8, 0.25, 0.5, 0.75, 1]) {
      const disk = run(beta);
      assert.ok(disk.thickness > 0 && disk.thickness <= previous);
      const p = point(disk, 0.5, 0, 0.5);
      near(p[2] / length(p), disk.thickness);
      near(point(disk, 0.5, 0, -0.5)[2], -p[2]);
      previous = disk.thickness;
    }
    const disk = run(), startPoint = point(disk, 1, 0.5);
    near(length(point(disk, 0, 0, 1)), 0);
    near(angle(point(disk, 1e-10), point(disk, 1e-10, Math.PI / 2)), Math.PI / 2);
    const r2 = samples.map(({ position: [x,y] }) => x * x + y * y);
    const rotation = 0.3 * (1 + r2.length * referenceDiameter ** 2 / r2.reduce((s, v) => s + v, 0));
    for (let i = 0; i < steps; i++) run(1, 1 / steps);
    near(angle(startPoint, point(run(), 1, 0.5 + rotation)), rotation);
    assert.deepEqual(run(0), start);
    near(angle(startPoint, point(run(), 1, 0.5)), 0);
  }
});

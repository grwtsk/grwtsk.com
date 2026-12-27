import assert from 'node:assert/strict';
import test from 'node:test';
import { rotationFlow } from '../src/colonization/flow.js';
import { PerspectiveCamera, Vector3 } from 'three';
import { frameCamera, orbit } from '../src/colonization/camera.js';
import { drawingGeometry, viewportRoots } from '../src/colonization/render.js';
import { growthTrace, visibleAt } from '../src/colonization/trace.js';

const near = (actual, expected, tolerance = 1e-10) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} differs from ${expected}`);

const still = [0, 0, 0], dt = 1 / 60;
function pair() {
  const nodes = [
    { parent: -1, position: [0, 0, 0] }, { parent: 0, position: [0.1, 0, 0] },
    { parent: 1, position: [0.2, 0.1, 0] }, { parent: 1, position: [0.2, -0.1, 0] },
  ];
  return { nodes, roots: 1, weightUnit: 1, votes: [[], [], [{ weight: 1 }], [{ weight: 8 }]] };
}

test('eightfold volume gives fourfold relaxation time in the same local fluid', () => {
  const samples = [];
  const fluid = {
    step: () => true,
    sample(point, out) {
      samples.push(point.slice());
      out[0] = out[1] = 0;
      out[2] = 0.5;
    },
  };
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
  flow.advance(dt, still);
  near(samples[2][2], small);
  near(samples[3][2], large);
  assert.deepEqual(trace, before);
});

test('revealed volume sets inertia and hidden buds shed their previous motion', () => {
  const fluid = { step: () => true, sample(p, out) { out[0] = 1; } };
  const flow = rotationFlow(pair(), { fluid });
  flow.advance(dt, still, { complete: 2, edges: 3, growth: 1 / 8 });
  near(flow.offsets[6], flow.offsets[9]);
  flow.advance(dt, still, { complete: 2, edges: 2, growth: 0 });
  assert.ok(flow.offsets[6] > 0);
  assert.equal(flow.offsets[9], 0);
  flow.advance(dt, still, { complete: 0, edges: 0, growth: 0 });
  assert.ok(flow.offsets.every(x => x === 0));
});

test('real mixed-axis rotation, reversal and release move tethered buds while roots stay pinned', () => {
  const trace = pair();
  const flow = rotationFlow(trace, { cells: 8 });
  const anchor = [0.1, 0.01, 0];
  flow.pin(anchor);
  assert.equal(flow.version, 1);
  flow.pin(anchor);
  assert.equal(flow.version, 1);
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

test('perimeter roots stay attached at equal arc lengths through orbit and resize', () => {
  const camera = new PerspectiveCamera(), count = 192;
  const roots = Array.from({ length: count }, (_, i) => [i / count, 0, 0]);
  const trace = growthTrace({ roots, attractors: [], maxNodes: count });
  const flow = rotationFlow(trace);
  const drawing = drawingGeometry(trace), anchors = new Float64Array(3 * count);
  for (const [width, height, yaw, tilt] of [[1440, 820, 0.2, 0.075], [390, 782, 3, -1.43],
    [844, 310, -0.8, 1.43], [180, 240, 2, 0.95]]) {
    const scale = frameCamera(camera, width, height, yaw, tilt);
    flow.pin(viewportRoots(camera, { width, height }, scale, anchors));
    drawing.update(visibleAt(trace, 0), false, flow);
    const inset = 0.5 + 0.75 * Math.max(0.85, Math.min(3.4, scale / 118));
    const w = width - 2 * inset, h = height - 2 * inset;
    for (let i = 0; i < count; i++) {
      const point = new Vector3().fromBufferAttribute(drawing.points.attributes.position, i).project(camera);
      const x = (1 + point.x) * width / 2 - inset, y = (1 - point.y) * height / 2 - inset;
      const s = (w / 2 + 2 * i * (w + h) / count) % (2 * (w + h));
      near(x, Math.max(0, Math.min(w, s, 2 * w + h - s)), 1e-4);
      near(y, Math.max(0, Math.min(h, s - w, 2 * (w + h) - s)), 1e-4);
    }
  }
  drawing.dispose();
});

test('pinning and fluid motion preserve fork continuity and exact attachment to every growing tip', () => {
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
    flow.pin([0, -0.4, 0.1]);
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
    assert.equal(drawing.points.drawRange.count, point);
  }
  assert.deepEqual(trace, initial);
  drawing.dispose();
});

test('real orbit velocity includes automatic motion, drag, elevation and coast', () => {
  const canvas = Object.assign(new EventTarget(), {
    clientWidth: 800, clientHeight: 600, setPointerCapture() {},
  });
  const controller = new AbortController();
  const draw = orbit(canvas, controller.signal, () => {}, 24);
  const tick = delta => draw({ delta, width: 800, height: 600, reduced: false });
  const event = (name, props) => canvas.dispatchEvent(Object.assign(new Event(name), props));
  tick(0);
  near(tick(0.1).angularVelocity[1], 0.045);
  event('pointerdown', { isPrimary: true, button: 0, pointerId: 1, clientX: 400, clientY: 300 });
  event('pointermove', { pointerId: 1, clientX: 325, clientY: 380 });
  const [x, y, z] = tick(0.1).angularVelocity;
  assert.ok(x < 0 && y > 0.045 && z > 0);
  event('pointerup', { pointerId: 1 });
  assert.ok(tick(0.05).angularVelocity[1] > 0.045);
  event('keydown', { key: ' ' });
  const still = tick(0.05);
  assert.ok(still.paused);
  near(Math.hypot(...still.angularVelocity), 0);
  controller.abort();
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { BufferGeometry, Float32BufferAttribute, PerspectiveCamera, Vector3 } from 'three';
import local from '../.generated/bud-responses.js';
import { budResponses } from '../src/colonization/bud-spectrum.js';
import { frameCamera } from '../src/colonization/camera.js';
import { focusCircle, zeroSphereRadius } from '../src/colonization/circle.js';
import { gravityStrength } from '../src/colonization/dynamics.js';
import { treeField } from '../src/colonization/field.js';
import { rotationFlow } from '../src/colonization/flow.js';
import { createDiskFraming } from '../src/colonization/framing.js';
import { drawingGeometry } from '../src/colonization/render.js';
import { spatialTrace } from '../src/colonization/spatial.js';
import { growthTrace, visibleAt } from '../src/colonization/trace.js';

function cloud(...buds) {
  const points = new BufferGeometry();
  points.setAttribute('position', new Float32BufferAttribute(buds.flatMap(b => b.slice(0, 3)), 3));
  points.setAttribute('diameter', new Float32BufferAttribute(buds.map(b => b[3]), 1));
  points.setDrawRange(0, buds.length);
  return points;
}
function centered(camera, center) {
  const { x, y, z } = center.clone().project(camera);
  assert.ok(Math.hypot(x, y) < 1e-7 && Math.abs(z) < 1);
}

test('framing uses revealed volume, excluding roots, zero-mass and unrevealed slots', () => {
  const points = cloud([80, 0, 0, 5], [-2, 1, 0, 1], [1, 1, 3, 2], [90, 0, 0, 0], [20, 0, 0, 3]);
  points.setDrawRange(1, 3);
  const follow = createDiskFraming(), camera = new PerspectiveCamera();
  const center = new Vector3(6 / 9, 1, 24 / 9);
  let previous;
  for (const [width, height, pitch] of [[320, 780, 0], [780, 320, Math.PI / 2], [320, 320, Math.PI]]) {
    frameCamera(camera, width, height, 0.2, pitch);
    const orientation = camera.quaternion.clone();
    const scale = follow(camera, points, { width, height });
    centered(camera, center);
    assert.ok(camera.quaternion.equals(orientation));
    assert.equal(scale, previous ?? scale);
    previous = scale;
    for (const i of [1, 2]) {
      const v = new Vector3().fromBufferAttribute(points.attributes.position, i).project(camera);
      assert.ok(Math.hypot(v.x, v.y) <= 0.84 + 1e-8 && Math.abs(v.z) < 1);
    }
  }
});

test('expansion fits immediately, contraction eases, and inspecting freezes the zoom', () => {
  const camera = new PerspectiveCamera(), follow = createDiskFraming();
  const frame = { width: 800, height: 400, delta: 1 / 60 };
  assert.ok(Number.isFinite(follow(camera, cloud(), frame)));
  centered(camera, new Vector3());
  const close = cloud([2, -1, 4, 1]), far = cloud([-24, 0, 0, 1], [24, 0, 0, 1]);
  const tight = follow(camera, close, { ...frame, reduced: true });
  centered(camera, new Vector3(2, -1, 4));
  const wide = follow(camera, far, frame);
  assert.ok(wide > 0 && wide < tight);
  assert.equal(wide, createDiskFraming()(camera, far, frame));
  assert.ok(Math.abs(new Vector3(0, 0, -24).project(camera).z) < 1);
  assert.equal(follow(camera, close, { ...frame, paused: true }), wide);
  const easing = follow(camera, close, frame);
  assert.ok(easing > wide && easing < tight);
  assert.equal(follow(camera, close, { ...frame, modeChanged: true }), tight);
});

test('manual zoom holds the last fit through expansion and contraction while tracking the mass center', () => {
  const camera = new PerspectiveCamera(), follow = createDiskFraming();
  const frame = { width: 800, height: 600, delta: 1 };
  const compact = cloud([-1, 0, 0, 1], [1, 0, 0, 1]);
  const escaped = cloud([0, 2, 0, 1], [90, 2, 0, 2]);
  const fit = follow(camera, compact, frame);
  const distance = camera.position.z;
  // The escaping bud moves on the same step as the first gesture.
  frame.zoom = 8;
  assert.equal(follow(camera, escaped, frame), 8 * fit);
  centered(camera, new Vector3(80, 2, 0));
  assert.equal(camera.position.z, distance);
  assert.equal(follow(camera, compact, frame), 8 * fit);
  centered(camera, new Vector3());
  frame.zoom = 1;
  assert.equal(follow(camera, escaped, frame), fit);
  frame.zoom = null;
  const wide = follow(camera, escaped, frame);
  assert.equal(wide, createDiskFraming()(camera, escaped, frame));
  assert.ok(wide < fit);
  frame.zoom = 0.25;
  assert.equal(follow(camera, compact, frame), wide / 4);
  frame.paused = true;
  frame.zoom = null;
  assert.equal(follow(camera, compact, frame), fit);
  assert.equal(follow(camera, escaped, frame), wide);
});

test('wide manual views can recover distant buds and extreme input keeps the display matrices finite', () => {
  const camera = new PerspectiveCamera(), follow = createDiskFraming();
  const frame = { width: 800, height: 600, focusCircle: { radius: 0.5 } };
  const fit = follow(camera, cloud([0, 0, 0, 1]), frame);
  const far = cloud([0, 0, -10000, 1], [0, 0, 10000, 1]);
  for (const zoom of [1e-6, 1e6, Math.exp(-1000), Math.exp(1000)]) {
    frame.zoom = zoom;
    const scale = follow(camera, far, frame);
    if (zoom === 1e-6 || zoom === 1e6) assert.equal(scale, fit * zoom);
    if (zoom === 1e-6) for (const z of [-10000, 10000]) centered(camera, new Vector3(0, 0, z));
    assert.ok(scale > 0 && Number.isFinite(scale));
    assert.ok(frame.focusCircle.pixels > 0 && Number.isFinite(frame.focusCircle.pixels));
    for (const matrix of [camera.projectionMatrix, camera.projectionMatrixInverse, camera.matrixWorldInverse])
      assert.ok(matrix.elements.every(value => Number.isFinite(Math.fround(value))));
  }
  frame.zoom = null;
  assert.equal(follow(camera, far, frame), createDiskFraming()(camera, far, frame));
});

test('automatic pullback fades connections equally at every angle and stops fading on pause', () => {
  const follow = createDiskFraming(), camera = new PerspectiveCamera();
  const frame = { width: 900, height: 600, delta: 0.1 };
  const observe = (r, yaw = 0) => {
    frameCamera(camera, frame.width, frame.height, yaw, 0);
    follow(camera, cloud([-r, 0, 0, 1], [r, 0, 0, 1]), frame);
    return frame.wireOpacity;
  };
  assert.equal(observe(1), 0.5);
  const wide = observe(3);
  assert.ok(0.15 < wide && wide < 0.5);
  assert.equal(observe(3, Math.PI / 2), wide);
  frame.paused = true;
  assert.equal(observe(1), wide);
  frame.paused = false;
  assert.ok(observe(1) > wide);
  const distant = observe(10000);
  assert.ok(distant >= 0.15 && distant < wide);
});

test('the farthest escaping bud stays in frame as it recedes and the camera orbits', () => {
  const camera = new PerspectiveCamera(), follow = createDiskFraming();
  const points = cloud([-0.9, 0, 0, 2], [0.9, 0, 0, 2], [0, 0.1, 0, 2], [0, -0.1, 0, 2],
    [0, 0, 0.2, 2], [0, 0, -0.2, 2], [1, 0, 0, 1]);
  const { position } = points.attributes;
  let previous = Infinity;
  for (const distance of [1, 18, 120, 10000]) {
    position.setX(6, distance);
    const center = new Vector3(distance / 49, 0, 0);
    for (const [width, height, yaw] of [[320, 780, 0], [780, 320, Math.PI / 2], [320, 320, -Math.PI / 2]]) {
      frameCamera(camera, width, height, yaw, 0);
      const scale = follow(camera, points, { width, height, delta: 1 / 60 });
      centered(camera, center);
      if (yaw === 0) {
        assert.ok(scale < previous);
        previous = scale;
      }
      for (let i = 0; i < position.count; ++i) {
        const { x, y, z } = new Vector3().fromBufferAttribute(position, i).project(camera);
        assert.ok(Math.hypot(x, y) <= 0.84 + 1e-8 && Math.abs(z) < 1);
      }
    }
  }
});

test('tracking follows the simulated masses and leaves trajectories and the metric identical', () => {
  const state = JSON.parse(readFileSync(new URL('../.generated/colony.json', import.meta.url)));
  const trace = spatialTrace(growthTrace(treeField(state)));
  const start = () => rotationFlow(trace, { freeFall: true, gravityStrength, marks: state.vortex.roots,
    phaseCurrent: state.vortex.zeros.current, responses: budResponses(state.primes, local) });
  const baseline = start(), tracked = start(), geometry = drawingGeometry(trace);
  const base = new PerspectiveCamera(), display = new PerspectiveCamera(), follow = createDiskFraming();
  const viewport = { width: 800, height: 600 }, delta = 1 / 60;
  const scale = frameCamera(base, 800, 520, 0, 0);
  const circle = focusCircle(viewport, base, scale);
  const radius = zeroSphereRadius(viewport, base, scale);
  const sample = new Float64Array(6), p = new Vector3();
  for (let step = 0; step < 6; step++) {
    const cut = visibleAt(trace, trace.duration * 0.74 + step / 8);
    for (const flow of [baseline, tracked]) {
      flow.setSphere(radius);
      if (step) flow.advance(delta, undefined, cut);
    }
    const reference = baseline.opticalField(cut);
    frameCamera(base, 800, 520, step, -step / 2);
    const frame = { width: 800, height: 520, delta, focusCircle: circle, follow };
    const fit = geometry.prepare(frame, display.copy(base), cut, scale, tracked);
    const fittedPixels = frame.focusCircle.pixels;
    const projection = display.projectionMatrix.elements[0];
    // Inspect the same instant without advancing the automatic fit twice.
    frame.delta = 0;
    frame.zoom = step % 2 ? 0.62 : 3.6;
    const { metric, unit, wireWidth, wireOpacity } = geometry.prepare(frame, display.copy(base), cut, scale, tracked);
    assert.ok(Math.abs(display.projectionMatrix.elements[0] / projection - frame.zoom) < 1e-9);
    assert.ok(Math.abs(frame.focusCircle.pixels / fittedPixels - frame.zoom) < 1e-9);
    assert.equal(unit, fit.unit);
    assert.equal(wireWidth, fit.wireWidth);
    assert.equal(wireOpacity, fit.wireOpacity);
    assert.notEqual(frame.focusCircle, circle);
    assert.equal(frame.focusCircle.radius, circle.radius);
    assert.equal(tracked.version, baseline.version);
    assert.equal(tracked.slip, baseline.slip);
    assert.deepEqual(tracked.offsets, baseline.offsets);
    assert.deepEqual(metric.potential, reference.potential);
    const center = new Vector3();
    let total = 0;
    for (const i of trace.buds.keys()) {
      const mass = baseline.readOrbit(i, sample, cut);
      center.addScaledVector(p.fromArray(sample), mass);
      total += mass;
    }
    centered(display, center.divideScalar(total));
  }
  geometry.dispose();
});

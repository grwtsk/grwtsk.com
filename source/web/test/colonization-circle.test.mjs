import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { frameCamera } from '../src/colonization/camera.js';
import { circleAnchors, circlePoint, referenceRadius } from '../src/colonization/circle.js';
import { treeField } from '../src/colonization/field.js';
import { rotationFlow } from '../src/colonization/flow.js';
import { drawingGeometry } from '../src/colonization/render.js';
import { spatialTrace } from '../src/colonization/spatial.js';
import { growthTrace, visibleAt } from '../src/colonization/trace.js';
import { primesThrough } from '../src/k-theory/k0.js';

test('regular polygon fixtures close after one turn at every order', () => {
  for (const order of [1, 2, 14, 193, 294, 501]) {
    for (let i = 0; i < order; i++) {
      const point = circlePoint(i, order, 1);
      assert.deepEqual(circlePoint(i + order, order, 1), point);
      assert.deepEqual(circlePoint(i - order, order, 1), point);
      if (order % 2 === 0) {
        const opposite = circlePoint(i + order / 2, order, 1);
        assert.ok(point.every((v, k) => Math.abs(v + opposite[k]) < 1e-14));
      }
    }
  }
  assert.throws(() => circlePoint(0, 0, 1), RangeError);
});

test('transparent branch starts enclose 61.18% of the viewport through orbit and resize', () => {
  const count = 501;
  const roots = Array.from({ length: count }, (_, i) => circlePoint(i, count, referenceRadius));
  const attractors = roots.map(([x, y], i) => ({ position: [x, y, 0.12], eligible: [i] }));
  const trace = growthTrace({ roots, attractors, step: 0.05, kill: 0.03 });
  assert.equal(trace.remaining, 0);
  const anchors = circleAnchors(count);
  const camera = new PerspectiveCamera(), flow = rotationFlow(trace), drawing = drawingGeometry(trace);
  const cut = visibleAt(trace, trace.duration);
  const { position } = drawing.points.attributes;
  const starts = drawing.quads.attributes.branchStart;
  const projected = new Vector3();
  assert.throws(() => flow.pin([0, 0, 0]), RangeError);
  try {
    for (const [width, height, yaw, tilt] of [
      [700, 700, 0, 0], [1920, 972, 0.22, 0.075], [390, 780, 1.3, -1.43],
      [3440, 900, 2.4, 1.43], [320, 240, -4.5, 0.3], [700, 700, Math.PI, 0],
    ]) {
      const scale = frameCamera(camera, width, height, yaw, tilt);
      const pinned = anchors({ width, height }, camera, scale);
      flow.pin(pinned);
      const version = flow.version;
      flow.pin(pinned);
      assert.equal(flow.version, version);
      // Include resizing while paused, with no fluid step to invalidate the buffers.
      if (width === 390) flow.advance(1 / 60, [0.2, 1.1, -0.2], cut);
      drawing.update(cut, false, flow);
      assert.deepEqual(drawing.points.drawRange, { start: count, count });
      const r = Math.sqrt(0.6118 * width * height / Math.PI);
      assert.ok(Math.abs(Math.PI * r ** 2 / (width * height) - 0.6118) < 1e-12);
      for (let i = 0; i < count; i++) {
        const root = trace.nodes[count + i].parent;
        projected.fromBufferAttribute(starts, i);
        assert.deepEqual(projected, new Vector3().fromBufferAttribute(position, root));
        projected.project(camera);
        const theta = root * 2 * Math.PI / count;
        const dx = projected.x * width / 2 - r * Math.sin(theta);
        const dy = projected.y * height / 2 - r * Math.cos(theta);
        assert.ok(Math.hypot(dx, dy) < 0.0001);
      }
    }
  } finally {
    drawing.dispose();
  }
});

test('the prime roots turn at the vortex rate about the origin with playable buds on both sides', t => {
  const state = JSON.parse(readFileSync(new URL('../.generated/colony.json', import.meta.url), 'utf8'));
  const field = treeField(state);
  const trace = spatialTrace(growthTrace(field));
  const anchors = circleAnchors(field.roots);
  const flow = rotationFlow(trace, { spin: field.spin, axialSpeed: field.axialSpeed }), drawing = drawingGeometry(trace);
  const { real, imaginary, roots } = state.vortex;
  assert.equal(roots.length, trace.roots);
  t.after(drawing.dispose);
  const camera = new PerspectiveCamera(24, 1, 0.1, 16), point = new Vector3();
  const cut = visibleAt(trace, trace.duration);
  const { position } = drawing.points.attributes;
  const { frame, visible, pick } = drawing.projection;
  for (const [width, height, yaw, tilt, seconds] of [
    [900, 900, 0, 0, 0], [1280, 720, 0.22, 0.075, 1], [390, 780, Math.PI / 2, 0, 10],
    [900, 900, Math.PI, 0, 30], [1200, 800, 1.3, -1.43, 160],
  ]) {
    const scale = frameCamera(camera, width, height, yaw, tilt);
    flow.pin(anchors({ width, height }, camera, scale, field.spin * seconds));
    if (tilt < 0) flow.advance(1 / 60, [0.2, 1.1, -0.2], cut);
    frame(width, height, camera, scale);
    drawing.update(cut, false, flow);
    // Compare rendered world coordinates to the camera axis. A circle
    // painted at the right screen radius could still sit at the wrong depth.
    const normal = camera.position.clone().normalize();
    const radius = referenceRadius * Math.sqrt(width * height);
    for (let i = 0; i < trace.roots; i++) {
      assert.ok(Math.abs(point.fromBufferAttribute(position, i).dot(normal)) < 1e-7);
      const theta = Math.atan2(imaginary, real) - roots[i].remaining +
        Math.atan2(roots[i].sumY, roots[i].sumX) + seconds * field.axialSpeed * imaginary / real;
      point.project(camera);
      assert.ok(Math.hypot(point.x * width / 2 - radius * Math.cos(theta),
        point.y * height / 2 - radius * Math.sin(theta)) < 0.0001);
    }

    const primes = new Set();
    for (let i = trace.roots; i < trace.nodes.length; i++) {
      if (drawing.position(i, point)) for (const { label } of trace.votes[i]) primes.add(label);
    }
    assert.deepEqual(primes, new Set(primesThrough(state.range.lastPrime)));
    const center = new Vector3().project(camera).z;
    for (const side of [-1, 1]) {
      // Witness a playable bud at least halfway into each half of the unit ball.
      assert.ok(visible().some(({ i, node, x, y, depth }) =>
        side * point.fromBufferAttribute(position, i).dot(normal) > 0.5 &&
        side * (center - depth) > 0 && pick(x, y) === node));
    }
  }
});

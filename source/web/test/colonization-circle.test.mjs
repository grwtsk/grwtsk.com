import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { frameCamera } from '../src/colonization/camera.js';
import { circleAnchors, circleOrder, circlePoint, referenceRadius } from '../src/colonization/circle.js';
import { rotationFlow } from '../src/colonization/flow.js';
import { drawingGeometry } from '../src/colonization/render.js';
import { growthTrace, visibleAt } from '../src/colonization/trace.js';

test('the rotation quotient has equal fibers and closes after one turn', () => {
  for (const [n, order] of [[1, 1], [14, 14], [193, 1], [294, 147], [6000000, 192]]) {
    assert.equal(circleOrder(n), order);
    assert.equal(n % order, 0);
    for (let i = 0; i < order; i++) {
      const point = circlePoint(i, order, 1);
      assert.deepEqual(circlePoint(i + n, order, 1), point);
      assert.deepEqual(circlePoint(i - order, order, 1), point);
      if (order % 2 === 0) {
        const opposite = circlePoint(i + order / 2, order, 1);
        assert.ok(point.every((v, k) => Math.abs(v + opposite[k]) < 1e-14));
      }
    }
  }
  assert.throws(() => circleOrder(0), RangeError);
});

test('transparent branch starts enclose 61.8% of the canvas through orbit and resize', () => {
  const count = 192;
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
      const r = Math.sqrt(0.618 * width * height / Math.PI);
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

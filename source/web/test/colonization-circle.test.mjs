import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { frameCamera } from '../src/colonization/camera.js';
import { circlePoint, referenceRadius, sphereAnchors } from '../src/colonization/circle.js';
import { treeField } from '../src/colonization/field.js';
import { rotationFlow } from '../src/colonization/flow.js';
import { drawingGeometry } from '../src/colonization/render.js';
import { spatialTrace } from '../src/colonization/spatial.js';
import { growthTrace, visibleAt } from '../src/colonization/trace.js';
import { primesThrough } from '../src/k-theory/k0.js';
import { specZ } from '../src/k-theory/spec-z.js';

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

test('the physical root sphere retains the original 61.18% reference calibration through orbit and resize', () => {
  const count = 501;
  const roots = Array.from({ length: count }, (_, i) => circlePoint(i, count, referenceRadius));
  const attractors = roots.map(([x, y], i) => ({ position: [x, y, 0.12], eligible: [i] }));
  const trace = growthTrace({ roots, attractors, step: 0.05, kill: 0.03 });
  assert.equal(trace.remaining, 0);
  const anchors = sphereAnchors(roots.map(([x, y], i) => ({ x, y, sumX: i + 1, sumY: 0, count })));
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
      const { radius, positions: pinned } = anchors({ width, height }, camera, scale);
      flow.pin(pinned);
      const version = flow.version;
      flow.pin(pinned);
      assert.equal(flow.version, version);
      // Include resizing while paused, with no fluid step to invalidate the buffers.
      if (width === 390) flow.advance(1 / 60, [0.2, 1.1, -0.2], cut);
      drawing.update(cut, false, flow);
      assert.deepEqual(drawing.points.drawRange, { start: count, count });
      // A tangent touches the near hemisphere, ahead of the equator.
      // Project the horizontal and vertical tangent points independently.
      const d = camera.position.length(), depth = radius ** 2 / d;
      const transverse = Math.sqrt(radius ** 2 - depth ** 2);
      const rim = (x, y) => new Vector3(x, y, depth - d).applyMatrix4(camera.matrixWorld).project(camera);
      const rx = rim(transverse, 0).x * width / 2, ry = rim(0, transverse).y * height / 2;
      assert.ok(Math.abs(rx - ry) < 1e-9);
      assert.ok(Math.abs(Math.PI * rx * ry / (width * height) - 0.6118) < 1e-12);
      for (let i = 0; i < count; i++) {
        const root = trace.nodes[count + i].parent;
        projected.fromBufferAttribute(starts, i);
        assert.deepEqual(projected, new Vector3().fromBufferAttribute(position, root));
        assert.ok(Math.abs(projected.length() - radius) < 1e-7);
        assert.ok(Math.abs(projected.z / radius - ((2 * root + 1) / count - 1)) < 1e-7);
        projected.project(camera);
        assert.ok(Math.hypot(projected.x * width / 2, projected.y * height / 2) < rx + 0.0001);
      }
    }
  } finally {
    drawing.dispose();
  }
});

test('root markers group zero phases by closed point in the selected Spec Z window', () => {
  const state = JSON.parse(readFileSync(new URL('../.generated/colony.json', import.meta.url), 'utf8'));
  const { closedPoints } = specZ(primesThrough(state.range.lastPrime));
  const { roots, zeros } = state.vortex;
  assert.deepEqual(roots.map(mark => mark.prime), closedPoints);
  assert.deepEqual(treeField(state).rootLabels, closedPoints.map(prime => [prime]));
  assert.equal(zeros.count, state.ordinates);
  // A single ordinate can select multiple primes. Each marker carries
  // the circular moment of its group of incidences.
  assert.equal(roots.reduce((sum, mark) => sum + mark.count, 0), state.incidences);
  for (const [i, { prime, sumX, sumY, count }] of roots.entries()) {
    assert.deepEqual([prime, count], state.primes[i].slice(0, 2));
    assert.ok(count > 1 && count <= zeros.count);
    const resultant = Math.hypot(sumX, sumY);
    assert.ok(resultant > 0 && resultant <= count);
  }
});

test('zero-volume prime markers turn with the vortex while buds remain pickable on both sides', t => {
  const state = JSON.parse(readFileSync(new URL('../.generated/colony.json', import.meta.url), 'utf8'));
  const field = treeField(state);
  const trace = spatialTrace(growthTrace(field));
  const anchors = sphereAnchors(state.vortex.roots);
  const flow = rotationFlow(trace, { spin: field.spin, axialSpeed: field.axialSpeed }), drawing = drawingGeometry(trace);
  const { real, imaginary, roots } = state.vortex;
  assert.equal(roots.length, trace.roots);
  t.after(drawing.dispose);
  const camera = new PerspectiveCamera(24, 1, 0.1, 16), point = new Vector3();
  const cut = visibleAt(trace, trace.duration);
  const { position, diameter } = drawing.points.attributes;
  const sample = new Float64Array(6);
  const { frame, visible, pick } = drawing.projection;
  for (const [width, height, yaw, tilt, seconds] of [
    [900, 900, 0, 0, 0], [1280, 720, 0.22, 0.075, 1], [390, 780, Math.PI / 2, 0, 10],
    [900, 900, Math.PI, 0, 30], [1200, 800, 1.3, -1.43, 160],
  ]) {
    const scale = frameCamera(camera, width, height, yaw, tilt);
    const { radius, positions, phase } = anchors({ width, height }, camera, scale, field.spin * seconds);
    assert.equal(phase, field.spin * seconds);
    flow.pin(positions);
    if (tilt < 0) flow.advance(1 / 60, [0.2, 1.1, -0.2], cut);
    frame(width, height, camera, scale);
    drawing.update(cut, false, flow);
    const normal = camera.position.clone().normalize();
    // Check that the rendered starts cannot all lie on a tilted ring.
    const start = i => new Vector3().fromBufferAttribute(position, i);
    const a = start(0), plane = start(1).sub(a).cross(start(2).sub(a)).normalize();
    assert.ok(roots.some((_, i) => Math.abs(start(i).sub(a).dot(plane)) > radius / 2));
    const depths = [];
    for (let i = 0; i < trace.roots; i++) {
      assert.equal(diameter.getX(i), 0);
      assert.equal(flow.readOrbit(i, sample, cut), 0);
      assert.equal(drawing.light.emitters[i], undefined);
      assert.equal(drawing.position(i, point), undefined);
      point.fromBufferAttribute(position, i);
      depths.push(point.dot(normal));
      assert.ok(Math.abs(point.length() - radius) < 1e-7);
      const theta = Math.atan2(imaginary, real) - roots[i].remaining +
        Math.atan2(roots[i].sumY, roots[i].sumX) + seconds * field.axialSpeed * imaginary / real;
      const radial = Math.hypot(point.x, point.y);
      assert.ok(Math.hypot(point.x / radial - Math.cos(theta), point.y / radial - Math.sin(theta)) < 1e-7);
    }
    assert.ok(Math.min(...depths) < -radius / 2 && Math.max(...depths) > radius / 2);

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

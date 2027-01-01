import assert from 'node:assert/strict';
import test from 'node:test';
import { Color, OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import { drawingGeometry, projectedRenderer } from '../src/colonization/render.js';
import { frameCamera } from '../src/colonization/camera.js';
import { createDiskFraming } from '../src/colonization/framing.js';
import { focusCircle } from '../src/colonization/circle.js';
import { circleContacts, circleRadius } from '../src/colonization/circular-contact.js';
import { visibleAt } from '../src/colonization/trace.js';

function tree(tips = [[-0.5, 0, 0], [0.5, 0, 0]]) {
  const nodes = [
    { position: [0, -0.5, 0], birth: 0, parent: -1 },
    { position: [0, 0, 0], birth: 1, parent: 0 },
    ...tips.map(position => ({ position, birth: 2, parent: 1 })),
  ];
  const limbs = nodes.slice(1).map(({ position: end, birth, parent }) =>
    ({ start: nodes[parent].position, end, birth }));
  const votes = [[], [], ...tips.map((_, i) => i
    ? [{ weight: 1, color: [0, 0, 1] }]
    : [{ weight: 3, color: [50, 49, 50] }, { weight: 5, color: [51, 51, 49] }])];
  return { nodes, limbs, votes, targets: [], roots: 1, duration: 2, weightUnit: 1,
    colorRange: [[0, 1], [0, 1], [0, 1]] };
}

function fixture(trace = tree()) {
  const dots = [];
  const ctx = {
    setTransform() {}, clearRect() { dots.length = 0; }, stroke() {}, beginPath() {},
    createLinearGradient() { return { addColorStop() {} }; },
    moveTo() {}, bezierCurveTo() {}, fill() {},
    arc(x, y, radius) { dots.push({ x, y, radius, color: this.fillStyle }); },
  };
  const renderer = projectedRenderer({ getContext: () => ctx }, trace);
  const frame = { width: 200, height: 200, ratio: 2, dark: false };
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.position.z = 2;
  camera.updateMatrixWorld();
  const draw = (t = 2, flow, active, predict, paused) =>
    renderer.draw(frame, camera, visibleAt(trace, t), 236, flow, active, predict, paused);
  return { renderer, draw, frame, dots, camera };
}

test('hit testing follows moving tips in CSS pixels and never selects roots, joints or hidden buds', () => {
  const { renderer, draw, dots, frame } = fixture();
  const { pick } = renderer;
  assert.equal(pick(50, 100), undefined);
  draw(1);
  assert.equal(pick(100, 100, 100), undefined);
  draw(1.5);
  assert.equal(pick(100, 150), undefined);
  assert.equal(pick(100, 100), undefined);
  assert.equal(pick(75, 100), 2);
  assert.equal(pick(125, 100), 3);
  assert.equal(pick(50, 100), undefined);
  assert.ok(Math.abs(dots[0].radius - 3 * Math.cbrt(0.5)) < 1e-6);
  for (const ratio of [1, 1.5, 2]) {
    frame.ratio = ratio;
    draw();
    assert.equal(pick(53, 100), 2);
    assert.equal(pick(53.1, 100), undefined);
    assert.equal(pick(52.5, 102.5), undefined, 'round silhouette');
    assert.equal(pick(151.6, 100), undefined);
    assert.equal(pick(151.6, 100, 1), 3);
    assert.equal(pick(90, 100, 80), 2);
    assert.equal(pick(-1, 100, 100), undefined);
  }
  const flow = { version: 1, offsets: new Float64Array(12) };
  flow.offsets[7] = 0.25;
  draw(2, flow);
  assert.equal(pick(50, 100), undefined);
  assert.equal(pick(50, 75), 2);
  draw(0, flow);
  assert.equal(pick(50, 75, 10), undefined);
  renderer.dispose();
});

test('occlusion and clipping agree with the visible point pass', () => {
  const { renderer, draw, dots } = fixture(tree([
    [0, 0, 0.5], [0, 0, 0], [0, 0, 3], [0.5, 0, -9], [1.05, 0, 0],
  ]));
  draw();
  assert.deepEqual(dots.map(d => d.radius), [1.5, 3], 'farthest first');
  assert.equal(renderer.pick(100, 100), 2);
  assert.equal(renderer.pick(150, 100), undefined);
  assert.equal(renderer.pick(199, 100, 10), undefined);
  renderer.dispose();
});

test('equal-volume buds keep their screen size across depths while orbit reverses occlusion', t => {
  const trace = tree([[0, 0, 1], [0, 0, 0], [0, 0, -1]]);
  trace.votes[2] = trace.votes[3];
  const drawing = drawingGeometry(trace), camera = new PerspectiveCamera(24, 1, 0.1, 16);
  t.after(drawing.dispose);
  const { frame, visible, pick } = drawing.projection;
  for (const [width, height] of [[240, 400], [1200, 800]]) {
    for (const yaw of [0, Math.PI]) {
      const scale = frameCamera(camera, width, height, yaw, 0);
      frame(width, height, camera, scale);
      drawing.update(visibleAt(trace, 2), true);
      const dots = visible();
      assert.equal(dots.length, 3);
      const near = yaw ? dots[2] : dots[0];
      assert.ok(dots.every(dot => dot.radius === near.radius && dot.radius > 0));
      assert.equal(pick(near.x + near.radius - 0.01, near.y), near.node);
      assert.equal(pick(near.x + near.radius + 0.01, near.y), undefined);
    }
  }
});

test('automatic zoom keeps each grown bud at its own CSS diameter as a tip escapes', t => {
  const trace = tree(), cut = visibleAt(trace, trace.duration);
  const { renderer, frame, dots } = fixture(trace);
  t.after(renderer.dispose);
  const camera = new PerspectiveCamera(), flow = { version: 0, offsets: new Float64Array(12) };
  frame.follow = createDiskFraming();
  frame.delta = 1 / 60;
  for (const [offset, ratio] of [[0, 1], [20, 2], [200, 1.5]]) {
    frame.ratio = ratio;
    flow.offsets[9] = offset;
    flow.offsets[11] = offset / 2;
    flow.version++;
    const scale = frameCamera(camera, frame.width, frame.height, 0, 0);
    renderer.draw(frame, camera, cut, scale, flow);
    const visible = renderer.visible();
    assert.deepEqual(visible.map(dot => dot.radius), [3, 1.5]);
    assert.deepEqual(dots.map(dot => dot.radius).sort(), [1.5, 3]);
    for (const { x, y, radius, node } of visible) {
      assert.equal(renderer.pick(x + radius - 0.01, y), node);
      assert.equal(renderer.pick(x + radius + 0.01, y), undefined);
    }
  }
  assert.ok(camera.position.length() > 100, 'the camera must actually pull back');
});

test('grazing contacts use the fixed screen radius and exclude clipped buds', t => {
  const bounds = { width: 400, height: 400 }, camera = new PerspectiveCamera(24, 1, 0.1, 16);
  const scale = frameCamera(camera, bounds.width, bounds.height, 0, 0);
  bounds.focusCircle = focusCircle(bounds, camera, scale);
  const focal = camera.projectionMatrix.elements[5] * bounds.height / 2;
  const offset = i => circleRadius(bounds) + (i ? 1.51 : 1.49);
  // Project all tips along a 3-4-5 diagonal just beyond the circle.
  // The last three lie before the near plane, beyond the far plane, and behind us.
  const trace = tree([3.8, 5.8, 7.8, 0.05, 17, -1].map((d, i) =>
    [0.6 * offset(i) * d / focal, 0.8 * offset(i) * d / focal, camera.position.z - d]));
  trace.votes[2] = trace.votes[3];
  const drawing = drawingGeometry(trace);
  t.after(drawing.dispose);
  drawing.projection.frame(bounds.width, bounds.height, camera, scale);
  drawing.update(visibleAt(trace, 2), true);
  const dots = drawing.projection.visible();
  assert.deepEqual(dots.map(dot => dot.node), [2, 3, 4]);
  assert.ok(dots.every((dot, i) =>
    Math.abs(Math.hypot(dot.x - bounds.width / 2, dot.y - bounds.height / 2) - offset(i)) < 1e-5));
  assert.ok(dots.every(dot => dot.radius === 1.5));
  assert.deepEqual(drawing.contacts, new Set([dots[0].i]));
  const contacts = circleContacts();
  assert.deepEqual([...contacts(bounds, dots).levels.keys()], [2]);
  drawing.update(visibleAt(trace, 1), true);
  assert.deepEqual(contacts(bounds, drawing.projection.visible()).exited, [2]);
});

test('the WebGL picker uses the last rendered camera and CSS scale across orbit and resize', () => {
  const trace = tree([[-0.15, 0, 0.12], [0.2, 0, -0.1]]);
  const drawing = drawingGeometry(trace), camera = new PerspectiveCamera();
  drawing.update(visibleAt(trace, 2), true);
  const { pick, frame } = drawing.projection;
  for (const [width, height, yaw] of [[1000, 600, 0.5], [390, 740, -0.4]]) {
    const scale = frameCamera(camera, width, height, yaw, 0.3);
    frame(width, height, camera, scale);
    const p = new Vector3(...trace.nodes[2].position).project(camera);
    const x = width * (1 + p.x) / 2, y = height * (1 - p.y) / 2;
    frameCamera(camera, width, height, yaw + 1.5, -0.2);
    assert.equal(pick(x, y), 2);
    assert.equal(pick(x + 6, y), undefined);
  }
  drawing.dispose();
});

test('unprojected collision colors and branch waves retain their amplitudes on theme changes', () => {
  const trace = tree(), drawing = drawingGeometry(trace);
  const levels = new Map(), cut = visibleAt(trace, trace.duration);
  const colors = drawing.points.attributes.color;
  for (const dark of [false, true]) {
    const paint = () => {
      drawing.update(cut, dark, undefined, levels);
      return Array.from({ length: colors.count }, (_, i) => new Color().fromBufferAttribute(colors, i));
    };
    const resting = paint();
    const wires = drawing.edges.attributes.color.array.slice();
    levels.set(2, 1);
    const [root, strong, quiet] = paint();
    assert.deepEqual(root, resting[0]);
    assert.deepEqual(quiet, resting[2]);
    assert.ok(strong.r > strong.g && strong.g > strong.b);
    assert.ok(strong.r - strong.b > 0.2, 'a near-neutral mixture remains visible');
    const lit = drawing.edges.attributes.color.array;
    assert.notDeepEqual(lit, wires);
    assert.deepEqual(lit.slice(16), wires.slice(16), 'unrelated limb stays grey');
    assert.deepEqual(lit.slice(12, 15), Float32Array.from(strong.toArray()));
    levels.set(2, 0.5);
    levels.set(3, 1);
    const [, fading, other] = paint();
    assert.ok(Math.abs(fading.r - (strong.r + resting[1].r) / 2) < 1e-6);
    assert.ok(other.b > other.r);
    for (let k = 0; k < 3; k++) {
      const expected = (strong.toArray()[k] * 0.5 + other.toArray()[k]) / 1.5;
      assert.ok(Math.abs(lit[k] - expected) < 1e-6, 'shared trunk blends both tip colors');
    }
    levels.clear();
    assert.deepEqual(paint(), resting);
    assert.deepEqual(drawing.edges.attributes.color.array, wires);
  }
  drawing.dispose();
});

test('Canvas keeps bud silhouettes grey through contact, pause, fading and prediction', t => {
  const { renderer, draw, dots, frame, camera } = fixture();
  frame.focusCircle = { pixels: 13 };
  t.after(renderer.dispose);
  const levels = new Map();
  const paint = (x, next, paused = false) => {
    camera.position.x = x;
    camera.updateMatrixWorld();
    draw(2, undefined, levels, next && (visible => {
      assert.deepEqual(visible.map(d => d.node), [2, 3]);
      return next;
    }), paused);
    return dots.toSorted((a, b) => a.x - b.x).map(d => new Color(d.color));
  };
  const grey = c => c.r === c.g && c.g === c.b;
  for (const dark of [false, true]) {
    frame.dark = dark;
    frame.reduced = false;
    assert.ok(paint(0, { node: 2, phase: 1 }).every(grey));
    // The left bud's radius is 3px and the circle extends 13px from center.
    const silent = paint(-0.341, undefined, true);
    assert.ok(silent.every(grey));
    assert.equal(levels.size, 0);
    levels.set(2, 1);
    assert.deepEqual(paint(-0.341, { node: 3, phase: 1 }), silent);
    assert.ok(paint(-0.339).every(grey));
    levels.set(2, 0.5);
    frame.reduced = true;
    const [old, current] = paint(0.4, { node: 2, phase: 0.9 });
    assert.ok(grey(old));
    assert.ok(grey(current));
    levels.clear();
    assert.ok(paint(0).every(grey));
  }
});

test('contact selects bud pigment while red light reaches both sides of the circle', t => {
  const trace = tree(), drawing = drawingGeometry(trace);
  t.after(drawing.dispose);
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  const { points, edges, projection } = drawing;
  const { color, radiance } = points.attributes;
  const frame = (x, time = 2) => {
    camera.position.set(x, 0, 2);
    camera.updateMatrixWorld();
    projection.frame(200, 200, camera, 236);
    drawing.update(visibleAt(trace, time), true);
  };
  const light = geometry => {
    const rgb = geometry.attributes.radiance.array;
    for (let j = 0; j < rgb.length; j += 3) rgb[j] = 4 * Math.PI;
  };
  const wire = edges.attributes.color;
  for (const [x, inside, outside] of [[-0.5, 1, 2], [0.5, 2, 1]]) {
    frame(x);
    assert.deepEqual(drawing.contacts, new Set([inside]));
    if (inside === 1) assert.ok(color.getX(1) > color.getY(1));
    else assert.ok(color.getZ(2) > color.getX(2));
    assert.equal(color.getX(outside), color.getY(outside));
    assert.equal(color.getY(outside), color.getZ(outside));
    const pigment = color.array.slice(), base = wire.array.slice();
    light(points);
    drawing.illuminate(light);
    assert.deepEqual(color.array, pigment, 'reflection leaves the underlying pigment unchanged');
    assert.deepEqual([...radiance.array.slice(3, 9)], [1, 0, 0, 1, 0, 0]);
    for (const j of [3, 5]) {
      assert.ok(Math.abs(wire.getX(j) - (base[4 * j] + 1) / 2) < 1e-6);
      assert.ok(Math.abs(wire.getY(j) - base[4 * j + 1] / 2) < 1e-6);
      assert.ok(Math.abs(wire.getZ(j) - base[4 * j + 2] / 2) < 1e-6);
    }
  }
  // A rewind without another camera change must drop the old contact.
  drawing.update(visibleAt(trace, 1), true);
  assert.equal(drawing.contacts.size, 0);
});

test('a forecast behind another tip is visible and playable at the original radius', () => {
  const { renderer, draw, dots } = fixture(tree([[0, 0, 0.5], [0, 0, 0]]));
  draw(2, undefined, new Map([[2, 1]]), () => ({ node: 3, phase: 0.4 }));
  assert.deepEqual(dots.map(d => d.radius), [3, 1.5]);
  assert.equal(renderer.pick(100, 100), 3);
  assert.equal(renderer.pick(102, 100), 2);
  draw();
  assert.equal(renderer.pick(100, 100), 2);
  renderer.dispose();
});

test('audio positions follow partial, displaced and offscreen terminal buds in world coordinates', () => {
  const { renderer, draw } = fixture(tree([[-0.5, 0, 0], [2, 0, 0.5]]));
  const out = new Vector3();
  assert.equal(renderer.position(2, out), undefined);
  draw(1.5);
  assert.equal(renderer.position(0, out), undefined);
  assert.equal(renderer.position(1, out), undefined);
  assert.equal(renderer.position(2, out), out);
  assert.deepEqual(out.toArray(), [-0.25, 0, 0]);
  const flow = { version: 1, offsets: new Float64Array(12) };
  flow.offsets[10] = 0.25;
  draw(2, flow);
  assert.deepEqual(renderer.visible().map(d => d.node), [2]);
  assert.deepEqual(renderer.position(3, out).toArray(), [2, 0.25, 0.5]);
  draw(1, flow);
  assert.equal(renderer.position(3, out), undefined);
  renderer.dispose();
});

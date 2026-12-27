import assert from 'node:assert/strict';
import test from 'node:test';
import { Color, OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import { drawingGeometry, projectedRenderer } from '../src/colonization/render.js';
import { frameCamera } from '../src/colonization/camera.js';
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
    setTransform() {}, fillRect() { dots.length = 0; }, stroke() {}, beginPath() {},
    moveTo() {}, bezierCurveTo() {}, fill() {},
    arc(x, y, radius) { dots.push({ x, y, radius, color: this.fillStyle }); },
  };
  const renderer = projectedRenderer({ getContext: () => ctx }, trace);
  const frame = { width: 200, height: 200, ratio: 2, dark: false };
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.position.z = 2;
  camera.updateMatrixWorld();
  const draw = (t = 2, flow, active) =>
    renderer.draw(frame, camera, visibleAt(trace, t), 236, flow, active);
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

test('only sounding buds reveal their collision hue, also on paused frames and theme changes', () => {
  const trace = tree(), drawing = drawingGeometry(trace);
  const { renderer, draw, dots, frame } = fixture(trace);
  const levels = new Map(), cut = visibleAt(trace, trace.duration);
  const colors = drawing.points.attributes.color;
  function paint() {
    draw(2, undefined, levels);
    drawing.update(cut, frame.dark, undefined, levels);
    const rgb = Array.from({ length: colors.count }, (_, i) => new Color().fromBufferAttribute(colors, i));
    assert.deepEqual(dots.map(d => d.color), rgb.slice(1).map(c => c.getStyle()));
    return rgb;
  }
  for (const dark of [false, true]) {
    frame.dark = dark;
    const resting = paint();
    const wires = drawing.edges.attributes.color.array.slice();
    levels.set(2, 1);
    const [root, strong, quiet] = paint();
    assert.deepEqual(root, resting[0]);
    assert.deepEqual(quiet, resting[2]);
    assert.ok(strong.r > strong.g && strong.g > strong.b);
    assert.ok(strong.r - strong.b > 0.2, 'a near-neutral mixture remains visible');
    levels.set(2, 0.5);
    levels.set(3, 1);
    const [, fading, other] = paint();
    assert.ok(Math.abs(fading.r - (strong.r + resting[1].r) / 2) < 1e-6);
    assert.ok(other.b > other.r);
    assert.deepEqual(drawing.edges.attributes.color.array, wires);
    levels.clear();
    assert.deepEqual(paint(), resting);
  }
  renderer.dispose();
  drawing.dispose();
});

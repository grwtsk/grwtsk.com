import assert from 'node:assert/strict';
import test from 'node:test';
import { Color, PerspectiveCamera, Vector3 } from 'three';
import { displayColor, charcoal, white } from '../src/colonization/signals.js';
import { growthTrace, visibleAt } from '../src/colonization/trace.js';
import { frameCamera, orbit } from '../src/colonization/camera.js';
import { projectedRenderer, wireGeometry, drawingGeometry } from '../src/colonization/render.js';

const trace = growthTrace({
  attractors: [[0, 0, 0], [0, 0.3, 0], [0, 0.6, 0], [0.1, 0.9, -0.1], [3, 0, 0]]
    .map(position => ({ position })),
  influence: 0.42, kill: 0.09, step: 0.1,
});

test('a time cut hides captured targets and reveals each new edge before its child', () => {
  assert.equal(trace.remaining, 1);
  assert.equal(trace.reason, 'stalled');
  assert.equal(trace.limbs.length, trace.nodes.length - 1);
  assert.deepEqual(visibleAt(trace, 0), { time: 0, complete: 0, edges: 0, growth: 0, consumed: 1 });
  assert.deepEqual(visibleAt(trace, 1.5), { time: 1.5, complete: 1, edges: 2, growth: 0.5, consumed: 1 });
  const end = visibleAt(trace, 500);
  assert.equal(end.complete, trace.limbs.length);
  assert.equal(end.edges, end.complete);
  assert.equal(end.consumed, 4);
  assert.equal(end.growth, 0);
  assert.equal(trace.targets.at(-1).death, Infinity);
});

test('the wire is exactly one pair per recorded edge, including on rewind', () => {
  const { geometry, update } = wireGeometry(trace.limbs);
  const { position } = geometry.attributes;
  assert.deepEqual(Object.keys(geometry.attributes), ['position']);
  assert.equal(position.count, 2 * trace.limbs.length);
  for (const time of [0, 1.5, 2, 3.05, trace.duration, 2.9, 0, 1.5, trace.duration]) {
    const cut = visibleAt(trace, time);
    update(cut);
    assert.equal(geometry.drawRange.count, 2 * cut.edges);
    for (let i = 0; i < cut.edges; i++) {
      const { start, end } = trace.limbs[i];
      const t = i < cut.complete ? 1 : cut.growth;
      const endpoint = end.map((x, j) => start[j] + (x - start[j]) * t);
      assert.deepEqual(position.array.slice(i * 6, i * 6 + 6), new Float32Array([...start, ...endpoint]));
    }
  }
  geometry.dispose();
});

test('camera aspect preserves circles and orbit keeps the origin centered', () => {
  const camera = new PerspectiveCamera();
  for (const [w, h] of [[1400, 800], [390, 740], [845, 300]]) {
    const scale = frameCamera(camera, w, h, 0, 0, 1);
    const a = new Vector3(1, 0, 0).project(camera);
    const b = new Vector3(0, 1, 0).project(camera);
    assert.ok(Math.abs(a.x * w - b.y * h) < 1e-8);
    assert.ok(Math.abs(a.x * w / 2 - scale) < 1e-8);
    frameCamera(camera, w, h, 2.4, -1.1, 1.8);
    const c = new Vector3().project(camera);
    assert.ok(Math.hypot(c.x, c.y) < 1e-10);
  }
});

test('camera controls are local, pause holds time, replay resets and reduced motion stops', () => {
  const canvas = new EventTarget(), life = new AbortController();
  let updates = 0;
  const tick = orbit(canvas, life.signal, () => updates++, trace.duration);
  const frame = { width: 540, height: 400, delta: 0.02, reduced: false };
  const press = key => canvas.dispatchEvent(Object.assign(new Event('keydown'), { key }));
  const start = tick(frame);
  press(' ');
  assert.equal(tick(frame).time, start.time);
  assert.equal(tick(frame).moving, false);
  press('+');
  assert.ok(tick(frame).scale > start.scale);
  press('r');
  assert.equal(tick({ ...frame, delta: 0 }).time, start.time);
  const rewinding = tick(frame).time;
  assert.ok(rewinding > 0 && rewinding < start.time);
  assert.ok(tick({ ...frame, delta: 1.48 }).time < 1e-10);
  assert.ok(tick(frame).time > 0);
  const finished = tick({ ...frame, reduced: true });
  assert.equal(finished.time, trace.duration);
  assert.equal(finished.moving, false);
  life.abort();
  press(' ');
  assert.equal(updates, 3);
});

test('the fallback projects the same growth trace and responds to pixel density', () => {
  const lines = [], points = [];
  const ctx = {
    setTransform() {}, beginPath() {}, moveTo() {}, stroke() {}, fillRect(...rect) { points.push(rect); },
    lineTo(x, y) { lines.push([x, y]); },
    arc(x, y, r) { points.push([x, y, r]); }, fill() {},
  };
  const canvas = { getContext: () => ctx };
  const renderer = projectedRenderer(canvas, trace);
  const camera = new PerspectiveCamera();
  const scale = frameCamera(camera, 350, 460, 0.5, 0.1, 1);
  renderer.draw({ width: 350, height: 460, ratio: 2, dark: true },
    camera, visibleAt(trace, trace.duration), scale);
  assert.equal(canvas.width, 700);
  assert.equal(canvas.height, 920);
  assert.equal(lines.length, trace.limbs.length);
  assert.deepEqual(points.shift(), [0, 0, 350, 460]);
  assert.equal(points.length, trace.roots + 1);
  assert.ok(points.flat().every(Number.isFinite));
  assert.ok(lines.flat().every(Number.isFinite));
  renderer.dispose();
});


test('uncolored geometry keeps its vote area and uses the contrasting logo ink', () => {
  const drawing = drawingGeometry(trace);
  const { edges, points } = drawing;
  for (const dark of [true, false]) {
    drawing.update(visibleAt(trace, trace.duration), dark);
    const expected = new Color(dark ? white : charcoal).toArray().map(Math.fround);
    for (const geometry of [edges, points]) {
      const colors = geometry.attributes.color;
      for (let i = 0; i < colors.count; i++)
        assert.deepEqual(new Vector3().fromBufferAttribute(colors, i).toArray(), expected);
    }
    assert.equal(points.attributes.diameter.getX(trace.roots), 1);
  }
  drawing.dispose();
});

test('bud area follows growth weight while fork colors inherit collision mass', () => {
  const fork = growthTrace({
    roots: [[0, 0, 0]], influence: 2, step: 0.25, kill: 0.1,
    attractors: [
      { position: [-0.5, 1, 0], color: { hue: 0, mass: 6 }, weight: 1 },
      { position: [0.5, 1, 0], color: { hue: 1 / 3, mass: 1 }, weight: 4 },
    ],
  });
  const drawing = drawingGeometry(fork);
  const { edges, points } = drawing;
  const children = new Set(fork.nodes.map(n => n.parent));
  const leaves = fork.nodes.flatMap((_, i) => children.has(i) ? [] : [i]);
  assert.equal(leaves.length, 2);
  for (const dark of [true, false]) {
    for (const time of [fork.duration, 0, fork.duration - 0.5, fork.duration]) {
      const cut = visibleAt(fork, time);
      drawing.update(cut, dark);
      const expected = rgb => displayColor({ rgb }, dark).toArray().map(Math.fround);
      assert.deepEqual(Array.from(points.attributes.color.array.slice(0, 3)), expected([6, 1, 0]));
      let index = 1;
      for (const i of leaves) {
        if (i > cut.edges) continue;
        assert.equal(fork.votes[i].length, 1);
        const { weight } = fork.votes[i][0];
        const rgb = weight === 1 ? [6, 0, 0] : [0, 1, 0];
        const offset = index * 3;
        assert.deepEqual(Array.from(points.attributes.color.array.slice(offset, offset + 3)), expected(rgb));
        const fraction = i <= cut.complete ? 1 : cut.growth;
        const length = points.attributes.diameter.getX(index);
        assert.ok(Math.abs(length ** 2 - weight * fraction ** 2) < 1e-5);
        for (const attr of ['position', 'color']) {
          const xyz = new Vector3().fromBufferAttribute(points.attributes[attr], index);
          assert.deepEqual(xyz, new Vector3().fromBufferAttribute(edges.attributes[attr], 2 * i - 1));
        }
        index++;
      }
      assert.equal(points.drawRange.count, index);
    }
  }
  drawing.dispose();
});

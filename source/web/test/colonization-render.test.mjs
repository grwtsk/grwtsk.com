import assert from 'node:assert/strict';
import test from 'node:test';
import { Color, CubicBezierCurve3, OrthographicCamera, PerspectiveCamera, Vector3, Vector4 } from 'three';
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

test('limbs without handles stay straight, including on rewind', () => {
  const plain = trace.limbs.map(({ start, end }) => ({ start, end }));
  const { geometry, controls, update } = wireGeometry(plain);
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
      for (let j = 0; j < 6; j++) {
        const k = j % 3;
        const expected = start[k] + (endpoint[k] - start[k]) * (j < 3 ? 1 : 2) / 3;
        assert.ok(Math.abs(controls.array[i * 6 + j] - expected) < 1e-7);
      }
    }
  }
  geometry.dispose();
});

function singleCurve(start, control1, control2, end) {
  const nodes = [{ position: start, parent: -1, birth: 0 }, { position: end, parent: 0, birth: 1 }];
  return {
    roots: 1, nodes, limbs: [{ start, control1, control2, end, birth: 1 }],
    targets: [], votes: [[], [{ weight: 1 }]], weightUnit: 1, duration: 1,
  };
}

test('lit spans follow the complete displaced cubic at the moving profile knots', t => {
  const trace = singleCurve([-0.5, 0, 0], [-0.5, 1, 0.25], [0.5, 1, -0.25], [0.5, 0, 0]);
  trace.bridges = [{ a: 1, b: 0, birth: 1, weight: 1 }];
  trace.votes[1][0].color = [1, 0, 0];
  const drawing = drawingGeometry(trace);
  t.after(drawing.dispose);
  const { quads, spans, profiles } = drawing.links;
  const active = new Map([[1, 1]]);
  const draw = (time, delta, flow) =>
    drawing.update(visibleAt(trace, time), true, flow, active, undefined, false, delta);
  function cubic({ branchStart, control1, control2, branchEnd }, i) {
    return new CubicBezierCurve3(...[branchStart, control1, control2, branchEnd]
      .map(attr => new Vector3().fromBufferAttribute(attr, i)));
  }
  function check() {
    assert.equal(quads.instanceCount, 1);
    assert.equal(quads.attributes.color.getW(0), 0, 'suppress the duplicate resting stroke');
    const full = cubic(quads.attributes, 0), profile = profiles[0];
    assert.equal(spans.instanceCount, profile.length / 5 - 1);
    for (let i = 0; i < spans.instanceCount; i++) {
      const span = cubic(spans.attributes, i);
      const start = profile[5 * i], end = profile[5 * i + 5];
      for (const f of [0, 0.37, 1])
        assert.ok(span.getPoint(f).distanceTo(full.getPoint(start + f * (end - start))) < 1e-6);
      const { color, endColor } = spans.attributes;
      for (const [attr, j] of [[color, 5 * i + 1], [endColor, 5 * i + 6]])
        assert.deepEqual(new Vector4().fromBufferAttribute(attr, i).toArray(), [...profile.slice(j, j + 4)]);
    }
  }
  draw(1, 0.04);
  check();
  draw(1, 0.07);
  check();
  assert.ok(profiles[0].some((value, j, profile) =>
    j % 5 === 0 && Math.abs(value - j / (profile.length - 5)) > 1e-6), 'the knots are nonuniform');
  draw(1, 0.36);
  check();
  draw(1, 0, { version: 1, offsets: Float64Array.of(0, 0, 0, 0.1, 0.2, 0.3) });
  check();
  draw(0, 0);
  assert.equal(spans.instanceCount, 0);
  active.clear();
  draw(1, 0);
  assert.equal(spans.instanceCount, 0);
  assert.ok(quads.attributes.color.getW(0) > 0);
});

test('prime focus changes only the resting grey of buds voting for that source', t => {
  const curve = singleCurve([-0.5, 0, 0], [-0.5, 1, 0], [0.5, 1, 0], [0.5, 0, 0]);
  curve.votes[1] = [
    { label: 7, partner: 5, color: [2, 1, 0] },
    { label: 3, partner: 5, color: [1, 0, 0] },
  ];
  const cut = visibleAt(curve, 1);
  const draw = prime => {
    const drawing = drawingGeometry(curve, prime);
    t.after(drawing.dispose);
    return drawing;
  };
  const normal = draw(), focused = draw(3), partner = draw(5), sameKey = draw(179);
  const ink = drawing => drawing.points.attributes.color.array;
  for (const dark of [true, false]) {
    for (const drawing of [normal, focused, partner, sameKey]) drawing.update(cut, dark);
    assert.deepEqual(ink(partner), ink(normal));
    assert.deepEqual(ink(sameKey), ink(normal));
    assert.deepEqual(ink(focused).slice(0, 3), ink(normal).slice(0, 3));
    assert.deepEqual(focused.edges.attributes.color.array, normal.edges.attributes.color.array);
    for (const attr of ['priority', 'diameter', 'position'])
      assert.deepEqual(focused.points.attributes[attr].array, normal.points.attributes[attr].array);
    const resting = ink(focused).slice();
    const [r, g, b] = resting.slice(3);
    assert.ok(r === g && g === b);
    assert.ok(dark ? r > ink(normal)[3] : r < ink(normal)[3]);
    for (const drawing of [normal, focused]) drawing.update(cut, dark, undefined, new Map([[1, 1]]));
    assert.deepEqual(ink(focused), ink(normal));
    focused.update(cut, dark);
    assert.deepEqual(ink(focused), resting);
  }
});

test('a partial strip traces the original cubic up to its growing bud, even after rewind', () => {
  const curve = singleCurve([-0.5, 0, 0], [-0.5, 1, 0.25], [0.5, 1, -0.25], [0.5, 0, 0]);
  const drawing = drawingGeometry(curve);
  const { branchStart, control1, control2, branchEnd } = drawing.quads.attributes;
  assert.equal(control1.data, control2.data);
  assert.equal(control1.data.stride, 6);
  const { start, end, control1: b, control2: c } = curve.limbs[0];
  function evaluate(a, b, c, d, t) {
    const s = 1 - t;
    return a.map((v, j) => s ** 3 * v + 3 * s * s * t * b[j] + 3 * s * t * t * c[j] + t ** 3 * d[j]);
  }
  for (const time of [0.05, 0.5, 1, 0.75, 0, 0.25, 1]) {
    const cut = visibleAt(curve, time);
    drawing.update(cut, false);
    assert.equal(drawing.quads.instanceCount, cut.edges);
    assert.deepEqual(drawing.points.drawRange, { start: 1, count: cut.edges });
    if (!time) continue;
    const fraction = cut.complete ? 1 : cut.growth;
    const controls = [branchStart, control1, control2, branchEnd].map(attr =>
      new Vector3().fromBufferAttribute(attr, 0).toArray());
    for (const t of [0, 0.2, 0.5, 0.8, 1]) {
      const original = evaluate(start, b, c, end, t * fraction);
      const partial = evaluate(...controls, t);
      assert.ok(original.every((x, j) => Math.abs(x - partial[j]) < 1e-7));
    }
    const bud = new Vector3().fromBufferAttribute(drawing.points.attributes.position, 1);
    assert.deepEqual(bud.toArray(), controls[3]);
    assert.equal(drawing.points.attributes.diameter.getX(1), Math.fround(1.5 * Math.cbrt(fraction)));
  }
  drawing.dispose();
});

test('camera aspect preserves circles and orbit keeps the origin centered', () => {
  const camera = new PerspectiveCamera();
  for (const [w, h] of [[1400, 800], [390, 740], [845, 300]]) {
    const scale = frameCamera(camera, w, h, 0, 0);
    const a = new Vector3(1, 0, 0).project(camera);
    const b = new Vector3(0, 1, 0).project(camera);
    assert.ok(Math.abs(a.x * w - b.y * h) < 1e-8);
    assert.ok(Math.abs(a.x * w / 2 - scale) < 1e-8);
    frameCamera(camera, w, h, 2.4, -1.1);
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
  press('-');
  assert.equal(tick(frame).scale, start.scale);
  assert.equal(updates, 1);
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
  assert.equal(updates, 2);
});

test('the fallback projects the same growth trace and responds to pixel density', () => {
  const lines = [], points = [];
  const ctx = {
    setTransform() {}, beginPath() {}, moveTo() {}, stroke() {}, clearRect(...rect) { points.push(rect); },
    bezierCurveTo(...curve) { lines.push(curve); },
    arc(x, y, r) { points.push([x, y, r]); }, fill() {},
  };
  const canvas = { getContext: () => ctx };
  const renderer = projectedRenderer(canvas, trace);
  const camera = new PerspectiveCamera();
  camera.zoom = 0.3; // Include the entire fixture to count all points.
  const scale = frameCamera(camera, 350, 460, 0.5, 0.1);
  renderer.draw({ width: 350, height: 460, ratio: 2, dark: true },
    camera, visibleAt(trace, trace.duration), scale);
  assert.equal(canvas.width, 700);
  assert.equal(canvas.height, 920);
  assert.equal(lines.length, trace.limbs.length);
  assert.deepEqual(points.shift(), [0, 0, 350, 460]);
  assert.equal(points.length, 1);
  assert.ok(points.flat().every(Number.isFinite));
  assert.ok(lines.flat().every(Number.isFinite));
  renderer.dispose();
});

test('red zeros draw separately from buds and leave overlapping buds visible', () => {
  const field = growthTrace({
    roots: [[0, 0, 0]], step: 0.25, kill: 0.05,
    attractors: [{ position: [0, 0, -0.25], weight: 1 }],
  });
  const drawing = drawingGeometry(field);
  const dots = [], fills = [];
  const ctx = {
    setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, bezierCurveTo() {}, stroke() {}, ellipse() {},
    arc(x, y, r) { dots.push([x, y, r]); },
    fill() { fills.push([this.fillStyle, this.globalAlpha]); },
  };
  const renderer = projectedRenderer({ getContext: () => ctx }, field);
  const camera = new PerspectiveCamera();
  const scale = frameCamera(camera, 400, 400, 0, 0);
  assert.deepEqual(drawing.points.drawRange, { start: 1, count: 0 });
  for (const dark of [false, true]) {
    for (const time of [0, 1, 0]) {
      const cut = visibleAt(field, time);
      drawing.update(cut, dark);
      assert.deepEqual(drawing.points.drawRange, { start: 1, count: time });
      assert.equal(drawing.quads.instanceCount, time);
      if (time) {
        const { position } = drawing.points.attributes;
        assert.equal(position.getZ(drawing.points.drawRange.start), -0.25);
        assert.deepEqual(new Vector3().fromBufferAttribute(drawing.quads.attributes.branchStart, 0),
          new Vector3(0, 0, 0));
      }
      const focusCircle = { radius: 0.1, pixels: 50 };
      renderer.draw({ width: 400, height: 400, ratio: 1, dark, focusCircle }, camera, cut, scale);
      assert.deepEqual(fills.splice(0, 3), [['#ff0000', 0.13], ['#0000ff', 0.13], ['#ff0000', 1]]);
      assert.deepEqual(dots.shift(), [200, 200, 2]);
      assert.equal(renderer.visible().length, time);
      const radius = 1.5;
      assert.equal(dots.length, time);
      if (time) {
        const [x, y, actual] = dots.shift();
        assert.deepEqual([x, y], [200, 200]);
        assert.ok(Math.abs(actual - radius) < 1e-10);
      }
      assert.deepEqual(fills.splice(0).map(([, alpha]) => alpha), time ? [1] : []);
    }
  }
  drawing.dispose();
  renderer.dispose();
});

test('a root limb joins the fixed red marker to the bud as the camera tracks and zooms', t => {
  const field = singleCurve([0.1, 0, 0], [0.05, 0, 0], [-0.1, 0, 0], [-0.15, 0, 0]);
  const dots = [], segments = [];
  const ctx = {
    setTransform() {}, clearRect() {}, beginPath() {}, stroke() {}, ellipse() {}, fill() {},
    createLinearGradient() { return { addColorStop() {} }; },
    moveTo(x, y) { this.start = [x, y]; },
    bezierCurveTo(bx, by, cx, cy, x, y) { segments.push([this.start, [x, y]]); },
    arc(x, y) { dots.push([x, y]); },
  };
  const renderer = projectedRenderer({ getContext: () => ctx }, field);
  t.after(renderer.dispose);
  const camera = new PerspectiveCamera();
  const scale = frameCamera(camera, 400, 400, 0, 0);
  const frame = { width: 400, height: 400, ratio: 1, dark: true, focusCircle: { radius: 0.1, pixels: 50 } };
  for (const zoom of [0.4, 1.2]) {
    camera.zoom = zoom;
    camera.position.x += 0.01;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    renderer.draw(frame, camera, visibleAt(field, 1), scale);
  }
  assert.equal(dots.length, 4);
  assert.deepEqual(segments, [dots.slice(0, 2), dots.slice(2)]);
  assert.deepEqual(dots[0], dots[2]);
  assert.notDeepEqual(dots[1], dots[3]);
});

test('a constant branch weight gives half opacity without dimming the logo ink', () => {
  const drawing = drawingGeometry(trace);
  const { edges, points } = drawing;
  assert.equal(edges.attributes.color.itemSize, 4);
  assert.equal(points.attributes.color.itemSize, 3);
  for (const dark of [true, false]) {
    drawing.update(visibleAt(trace, trace.duration), dark);
    const expected = new Color(dark ? white : charcoal).toArray().map(Math.fround);
    for (const geometry of [edges, points]) {
      const colors = geometry.attributes.color;
      for (let i = 0; i < colors.count; i++)
        assert.deepEqual(new Vector3().fromBufferAttribute(colors, i).toArray(), expected);
    }
    const rgba = edges.attributes.color;
    for (let i = 0; i < rgba.count; i++) assert.equal(rgba.getW(i), 0.5);
    assert.equal(drawing.quads.attributes.branchWidth, undefined);
    assert.equal(points.attributes.diameter.getX(trace.roots), 1.5);
  }
  drawing.dispose();
});

test('only branch opacity uses the full range of descendant weights throughout growth', () => {
  // The roots carry 8 and 0. Neither belongs to the edge range [1, 5].
  const nodes = [
    { position: [0, 0, 0], parent: -1, birth: 0 },
    { position: [0, -1, 0], parent: -1, birth: 0 },
    { position: [0, 1, 0], parent: 0, birth: 1 },
    { position: [1, 0, 0], parent: 0, birth: 1 },
    { position: [-1, 1, 0], parent: 2, birth: 2 },
    { position: [0, 2, 0], parent: 2, birth: 2 },
  ];
  const limbs = nodes.slice(2).map(({ parent, position, birth }) =>
    ({ start: nodes[parent].position, end: position, birth }));
  const vote = (weight, color) => [{ weight, color }];
  const votes = [[], [], [], vote(3, [0, 1, 0]), vote(1, [1, 0, 0]), vote(4, [0, 0, 1])];
  const fork = { nodes, limbs, votes, roots: 2, targets: [], duration: 2, weightUnit: 1 };
  const drawing = drawingGeometry(fork);
  const rgba = drawing.edges.attributes.color;
  const { branchStart, branchEnd, color, endColor } = drawing.quads.attributes;
  assert.equal(drawing.quads.isInstancedBufferGeometry, true);
  assert.equal(drawing.quads.index.count, 30);
  const strip = drawing.quads.attributes.position;
  assert.equal(strip.count, 12);
  for (let i = 0; i < strip.count; i++) {
    assert.equal(strip.getX(i), Math.fround(Math.floor(i / 2) / 5));
    assert.equal(strip.getY(i), i % 2 ? 1 : -1);
  }
  assert.equal(drawing.quads.attributes.branchWidth, undefined);
  assert.equal(branchStart.data.array, drawing.edges.attributes.position.array);
  assert.equal(branchStart.data, branchEnd.data);
  assert.equal(color.data.array, rgba.array);
  assert.equal(color.data, endColor.data);
  assert.equal(rgba.itemSize, 4);
  assert.equal(rgba.count, 2 * limbs.length);
  assert.equal(drawing.points.attributes.color.itemSize, 3);
  for (const dark of [true, false]) {
    for (const time of [0.5, 1.5, 2, 0.5]) {
      const cut = visibleAt(fork, time);
      drawing.update(cut, dark);
      assert.equal(drawing.edges.drawRange.count, 2 * cut.edges);
      assert.deepEqual(drawing.points.drawRange, { start: 2, count: cut.edges - 1 });
      assert.equal(drawing.quads.instanceCount, cut.edges);
      const colors = [[1, 0, 1], [0, 1, 0], [1, 0, 0], [0, 0, 1]];
      const opacity = [0.87, 0.5, 0.13, 0.685];
      for (let edge = 0; edge < cut.edges; edge++) {
        const rgb = displayColor({ rgb: colors[edge] }, dark).toArray();
        const expected = new Float32Array([...rgb, opacity[edge], ...rgb, opacity[edge]]);
        assert.deepEqual(rgba.array.slice(8 * edge, 8 * edge + 8), expected);
        assert.equal(color.getW(edge), Math.fround(opacity[edge]));
        assert.equal(endColor.getW(edge), color.getW(edge));
        const { start, end } = limbs[edge];
        assert.deepEqual(new Vector3().fromBufferAttribute(branchStart, edge).toArray(), start);
        const fraction = edge < cut.complete ? 1 : cut.growth;
        assert.deepEqual(new Vector3().fromBufferAttribute(branchEnd, edge).toArray(),
          start.map((x, j) => x + fraction * (end[j] - x)));
      }
    }
  }
  drawing.dispose();
});

test('seeking only uploads the two moving generations and releases the instanced geometry', () => {
  const drawing = drawingGeometry(trace);
  const { quads, points } = drawing;
  const xyz = quads.attributes.branchStart.data;
  const rgba = quads.attributes.color.data;
  drawing.update(visibleAt(trace, 1.5), true);
  const version = rgba.version;
  const time = trace.duration - 0.5;
  drawing.update(visibleAt(trace, time), true);
  assert.deepEqual(xyz.updateRanges, [
    { start: 6, count: 6 }, { start: 6 * (trace.limbs.length - 1), count: 6 },
  ]);
  assert.deepEqual(quads.attributes.control1.data.updateRanges, xyz.updateRanges);
  assert.deepEqual(points.attributes.diameter.updateRanges, [{ start: trace.roots, count: 1 }]);
  assert.equal(rgba.version, version);
  const before = xyz.version;
  drawing.update(visibleAt(trace, time), false);
  assert.equal(xyz.version, before);
  assert.equal(rgba.version, version + 1);
  let released = 0;
  quads.addEventListener('dispose', () => released++);
  drawing.dispose();
  assert.equal(released, 1);
});

test('flow transports a shared fork tangent and attached buds from the original trace', () => {
  const nodes = [
    { parent: -1, birth: 0, position: [-0.5, 0, 0] },
    { parent: 0, birth: 1, position: [0.25, 0, 0] },
    { parent: 1, birth: 2, position: [0.75, 0.5, 0.25] },
    { parent: 1, birth: 2, position: [0.75, -0.5, -0.25] },
  ];
  const limbs = nodes.slice(1).map(({ parent, position: end, birth }) => ({
    birth, start: nodes[parent].position, end,
    control1: parent ? [0.375, 0.125, 0] : [-0.375, 0, 0],
    control2: parent ? [0.625, end[1], end[2]] : [0.125, -0.125, 0],
  }));
  const votes = [[], [], [{ weight: 1, color: [1, 0, 0] }], [{ weight: 8, color: [0, 1, 0] }]];
  const fork = { nodes, limbs, votes, duration: 2, weightUnit: 1, roots: 1, targets: [] };
  const before = structuredClone(fork);
  const drawing = drawingGeometry(fork);
  const { branchStart, branchEnd, control1, control2 } = drawing.quads.attributes;
  const { position, diameter } = drawing.points.attributes;
  const view = (attr, i) => new Vector3().fromBufferAttribute(attr, i);
  const snapshot = () => [branchStart.data, control1.data, position, diameter,
    drawing.edges.attributes.color].map(attr => attr.array.slice());
  const full = visibleAt(fork, 2), partial = visibleAt(fork, 1.5);
  drawing.update(full, true);
  const original = snapshot();
  let strength = 0.5, calls = 0;
  const flow = {
    version: 0,
    map([x, y, z], out) {
      calls++;
      out[0] = x;
      out[1] = y + strength * x * x;
      out[2] = z;
    },
  };
  drawing.update(full, true, flow);
  const deformed = snapshot();
  assert.deepEqual(view(position, 0), new Vector3(-0.5, 0.125, 0));
  assert.deepEqual(view(branchStart, 0), view(position, 0));
  const joint = view(branchEnd, 0);
  const tangent = joint.clone().sub(view(control2, 0));
  assert.deepEqual(tangent, new Vector3(0.125, 0.15625, 0));
  for (const i of [1, 2]) {
    assert.deepEqual(view(branchStart, i), joint);
    assert.deepEqual(view(control1, i).sub(joint), tangent);
    assert.deepEqual(view(branchEnd, i), view(position, i));
  }
  assert.deepEqual(Array.from(diameter.array), [0, 1.5, 3]);
  const count = calls;
  drawing.update(full, false, flow);
  assert.equal(calls, count);
  drawing.update(partial, true, flow);
  for (const i of [1, 2]) {
    assert.deepEqual(view(control1, i).sub(joint), tangent.clone().multiplyScalar(0.5));
    assert.deepEqual(view(branchEnd, i), view(position, i));
  }
  strength = -0.5;
  flow.version++;
  drawing.update(partial, true, flow);
  assert.deepEqual(view(position, 0), new Vector3(-0.5, -0.125, 0));
  assert.deepEqual(view(branchEnd, 1), view(position, 1));
  // Evaluate the remapped cubic at t = 1/2 using its four y coordinates.
  assert.equal(view(branchEnd, 1).y, (-1 + 3 * 2 + 3 * 10 + 7) / (32 * 8));
  strength = 0.5;
  flow.version++;
  drawing.update(full, true, flow);
  assert.deepEqual(snapshot(), deformed);
  strength = -0.5;
  const replacement = { ...flow };
  drawing.update(full, true, replacement);
  assert.deepEqual(view(position, 0), new Vector3(-0.5, -0.125, 0));
  const paused = [calls, branchStart.data.version, control1.data.version, position.version];
  drawing.update(full, true, replacement);
  assert.deepEqual([calls, branchStart.data.version, control1.data.version, position.version], paused);
  drawing.update(full, true);
  assert.deepEqual(snapshot(), original);
  assert.deepEqual(fork, before);
  drawing.dispose();
});

test('bud volume follows collision weight and growth while forks inherit collision counts', () => {
  const fork = growthTrace({
    roots: [[0, 0, 0]], influence: 2, step: 0.25, kill: 0.1,
    attractors: [
      { position: [-0.5, 1, 0], color: [5, 0, 1], weight: 1 },
      { position: [0.5, 1, 0], color: [0, 1, 0], weight: 4 },
    ],
  });
  fork.weightUnit = 2.5;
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
      assert.deepEqual(Array.from(points.attributes.color.array.slice(0, 3)), expected([5, 1, 1]));
      assert.equal(points.attributes.diameter.getX(0), 0);
      let index = 1;
      for (const i of leaves) {
        if (i > cut.edges) continue;
        assert.equal(fork.votes[i].length, 1);
        const { weight } = fork.votes[i][0];
        const rgb = weight === 1 ? [5, 0, 1] : [0, 1, 0];
        const offset = index * 3;
        assert.deepEqual(Array.from(points.attributes.color.array.slice(offset, offset + 3)), expected(rgb));
        const fraction = i <= cut.complete ? 1 : cut.growth;
        const length = points.attributes.diameter.getX(index);
        assert.ok(Math.abs((length / 1.5) ** 3 - weight * fraction / fork.weightUnit) < 1e-6);
        for (const attr of ['position', 'color']) {
          const xyz = new Vector3().fromBufferAttribute(points.attributes[attr], index);
          assert.deepEqual(xyz, new Vector3().fromBufferAttribute(edges.attributes[attr], 2 * i - 1));
        }
        index++;
      }
      assert.deepEqual(points.drawRange, { start: fork.roots, count: index - fork.roots });
    }
  }
  drawing.dispose();
});

test('Canvas 2D keeps hairlines through zoom and density changes while buds stay opaque', () => {
  const pair = growthTrace({
    roots: [[-1, 0, 0], [1, 0, 0]], step: 0.25, kill: 0.1,
    attractors: [
      { position: [-1, 0.25, 0], weight: 1, color: [1, 2, 3] },
      { position: [1, 0.25, 0], weight: 4, color: [1, 2, 3] },
    ],
  });
  const strokes = [], fills = [];
  const ctx = {
    globalAlpha: 1,
    setTransform(x, _xy, _yx, y) { assert.equal(x, y); this.density = x; },
    beginPath() {}, moveTo() {}, bezierCurveTo() {}, arc() {},
    stroke() { strokes.push([this.globalAlpha, this.lineWidth * this.density]); },
    fill() { fills.push(this.globalAlpha); },
    clearRect() {},
  };
  const renderer = projectedRenderer({ getContext: () => ctx }, pair);
  const camera = new PerspectiveCamera();
  for (const zoom of [0.3, 0.03]) {
    camera.zoom = zoom;
    const scale = frameCamera(camera, 640, 480, 0, 0);
    for (const dark of [true, false]) {
      for (const [devicePixelRatio, expected] of [[1, 0.5], [1.5, 0.75], [2, 1], [3, 2 / 3]]) {
        const ratio = Math.min(2, devicePixelRatio);
        renderer.draw({ width: 640, height: 480, ratio, devicePixelRatio, dark },
          camera, visibleAt(pair, pair.duration), scale);
        assert.deepEqual(strokes.splice(0), [[Math.fround(0.13) / 2, expected], [Math.fround(0.87) / 2, expected]]);
        assert.deepEqual(fills.splice(0), [1, 1]);
      }
    }
  }
  renderer.dispose();
});

test('Canvas 2D culls outside strokes but retains crossings and grazing edges', () => {
  const rows = [0, 1.01, 1.5];
  const field = growthTrace({
    roots: rows.map(y => [-2, y, 0]), influence: 5, step: 4, kill: 0.1,
    attractors: rows.map((y, i) => ({ position: [2, y, 0], eligible: [i] })),
  });
  const ends = [];
  let dots = 0;
  const ctx = {
    setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, stroke() {}, fill() {},
    bezierCurveTo(...curve) { ends.push(curve.slice(-2)); },
    arc() { dots++; },
  };
  const renderer = projectedRenderer({ getContext: () => ctx }, field);
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.position.z = 2;
  camera.updateMatrixWorld();
  renderer.draw({ width: 100, height: 100, ratio: 2, dark: true },
    camera, visibleAt(field, field.duration), 100);
  assert.equal(ends.length, 2);
  assert.deepEqual(ends[0], [150, 50]);
  assert.ok(Math.abs(ends[1][1] + 0.5) < 1e-5);
  assert.equal(dots, 0);
  renderer.dispose();
});

test('Canvas 2D moves the spherical bud with the curve and skips its root', () => {
  const curve = singleCurve([-0.5, 0, 0], [-0.5, 0.5, 0], [0.5, 0.5, 0], [0.5, 0, 0]);
  curve.votes[1][0].weight = 8;
  const dots = [], path = [];
  const ctx = {
    setTransform() {}, clearRect() {}, beginPath() {}, stroke() {}, fill() {},
    moveTo(x, y) { path.push([x, y]); },
    bezierCurveTo(...rest) { path.push(rest.slice(-2)); },
    arc(x, y, r) { dots.push([x, y, r]); },
  };
  const renderer = projectedRenderer({ getContext: () => ctx }, curve);
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.position.z = 2;
  camera.updateMatrixWorld();
  const flow = {
    version: 1,
    map([x, y, z], out) { out[0] = x + 0.125; out[1] = y; out[2] = z; },
  };
  renderer.draw({ width: 100, height: 100, ratio: 2, dark: false }, camera, visibleAt(curve, 0.5), 118, flow);
  assert.deepEqual(path, [[31.25, 50], [56.25, 31.25]]);
  assert.deepEqual(dots.map(dot => dot.slice(0, 2)), [path[1]]);
  // With a 1.5 CSS pixel reference radius, half of eight units is visible.
  assert.ok(Math.abs((dots[0][2] / 1.5) ** 3 - 4) < 1e-6);
  renderer.dispose();
});

test('Canvas retains a curve entering the view even when both endpoints are offscreen', () => {
  const curve = singleCurve([-0.5, 1.5, 0], [-0.5, -0.5, 0], [0.5, -0.5, 0], [0.5, 1.5, 0]);
  const paths = [], dots = [];
  const ctx = {
    setTransform() {}, clearRect() {}, beginPath() {}, stroke() {}, fill() {},
    moveTo(...start) { paths.push(start); },
    bezierCurveTo(...rest) { paths.at(-1).push(...rest); },
    arc(x, y) { dots.push([x, y]); },
  };
  const renderer = projectedRenderer({ getContext: () => ctx }, curve);
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.position.z = 2;
  camera.updateMatrixWorld();
  for (const time of [1, 0.5, 1])
    renderer.draw({ width: 100, height: 100, ratio: 2, dark: false }, camera, visibleAt(curve, time), 100);
  const full = [25, -25, 25, 75, 75, 75, 75, -25];
  assert.deepEqual(paths, [full, [25, -25, 25, 25, 37.5, 50, 50, 50], full]);
  assert.deepEqual(dots, [[50, 50]]);
  renderer.dispose();
});

test('Canvas perspective handles preserve the projected tangents at both joints', () => {
  const curve = singleCurve([-1, 0, 0], [-1, 1, 0.5], [1, 1, -0.5], [1, 0, 0]);
  const path = [];
  const ctx = {
    setTransform() {}, clearRect() {}, beginPath() {}, stroke() {}, fill() {}, arc() {},
    moveTo(...start) { path.push(...start); },
    bezierCurveTo(...rest) { path.push(...rest); },
  };
  const renderer = projectedRenderer({ getContext: () => ctx }, curve);
  const camera = new PerspectiveCamera(90, 1, 0.1, 10);
  camera.position.z = 2;
  camera.updateMatrixWorld();
  renderer.draw({ width: 100, height: 100, ratio: 1, dark: true }, camera, visibleAt(curve, 1), 100);
  // Both joints have depth 2. The controls have depths 1.5 and 2.5.
  assert.deepEqual(path.map(Math.fround), [25, 50, 18.75, 25, 68.75, 25, 75, 50]);
  renderer.dispose();
});

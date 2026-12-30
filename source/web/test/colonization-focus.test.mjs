import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PerspectiveCamera, Raycaster, Vector3 } from 'three';
import { frameCamera } from '../src/colonization/camera.js';
import { focusCircle, shadowRadius, sphereAnchors } from '../src/colonization/circle.js';
import { circleContacts, circleRadius } from '../src/colonization/circular-contact.js';
import { gravityStrength } from '../src/colonization/dynamics.js';
import { treeField } from '../src/colonization/field.js';
import { rotationFlow } from '../src/colonization/flow.js';
import { focusAmount, focusBounds } from '../src/colonization/focus.js';
import { drawingGeometry } from '../src/colonization/render.js';
import { spatialTrace } from '../src/colonization/spatial.js';
import { growthTrace, visibleAt } from '../src/colonization/trace.js';

const state = JSON.parse(readFileSync(new URL('../.generated/colony.json', import.meta.url), 'utf8'));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} differs from ${b}`);

test('the center stays sharp and the two world-space boundaries have 13% and 87% blur', () => {
  const bounds = { inner: 0.05, outer: 0.45 };
  const blur = d => focusAmount(d, bounds);
  const { inner, outer } = bounds;
  near(blur(0), 0);
  // Halfway to the inner silhouette the smoothstep input is only 1/16.
  near(blur(inner / 2), 0.13 * 23 / 2048);
  near(blur(inner), 0.13);
  near(blur(inner + (outer - inner) / 4), 0.13 + 0.74 * 5 / 32);
  near(blur((inner + outer) / 2), 0.5);
  near(blur(outer), 0.87);
  near(blur(2 * outer), 0.87);
  let previous = blur(0);
  for (let i = 1; i <= 256; i++) {
    const current = blur(i * outer / 256);
    assert.ok(current > previous && current <= 0.87);
    previous = current;
  }
  // Both one-sided derivatives vanish at each transition.
  const h = inner * 1e-8;
  for (const edge of [inner, outer]) for (const sign of [-1, 1])
    assert.ok(Math.abs(blur(edge + sign * h) - blur(edge)) / h < 1e-5);
});

test('signed recall redistributes blur without moving the center or the outer boundary', () => {
  for (const outer of [0.4, 0.6]) {
    const bounds = { inner: 0.4, outer };
    for (const memory of [-1, -0.4, 0, 0.4, 1]) {
      let last = 0;
      for (let j = 0; j <= 100; j++) {
        const radius = outer * j / 100;
        const base = focusAmount(radius, bounds);
        const amount = focusAmount(radius, bounds, memory);
        near(amount, base - memory * base * (1 - base / 0.87));
        assert.ok(amount >= last && amount <= 0.87);
        last = amount;
      }
      near(focusAmount(0, bounds, memory), 0);
      near(focusAmount(outer, bounds, memory), 0.87);
      near(focusAmount(2 * outer, bounds, memory), 0.87);
    }
    const r = bounds.inner * 0.95;
    assert.ok(focusAmount(r, bounds, 1) < focusAmount(r, bounds));
    assert.ok(focusAmount(r, bounds, -1) > focusAmount(r, bounds));
  }
});

test('recall follows terminal masses into joints, bridges and their moving profile knots', t => {
  const nodes = [
    { position: [0, 0, 0], parent: -1, birth: 0 },
    { position: [0.25, 0, 0], parent: 0, birth: 1 },
    { position: [0.75, 0, 0], parent: 1, birth: 2 },
    { position: [0, 0.5, 0], parent: 1, birth: 3 },
  ];
  const trace = {
    roots: 1, nodes, targets: [], duration: 3, weightUnit: 1,
    votes: [[], [], [{ weight: 3, color: [1, 0, 0] }], [{ weight: 1, color: [0, 0, 1] }]],
    limbs: nodes.slice(1).map(({ position, birth, parent }) => ({
      start: nodes[parent].position, end: position, birth,
    })),
    bridges: [{ a: 2, b: 3, birth: 3, weight: 1 }],
  };
  const drawing = drawingGeometry(trace);
  t.after(drawing.dispose);
  const memory = { running: true, at: node => node === 2 ? 1 : -1 };
  const draw = time => drawing.update(visibleAt(trace, time), true, undefined,
    new Map([[2, 1]]), undefined, false, 0.1, memory);
  const { recall } = drawing.points.attributes;
  const branches = drawing.quads.attributes.recallPair;
  draw(2);
  assert.equal(branches.getY(0), 1, 'unborn terminals contribute no mass');
  draw(2.5);
  assert.equal(branches.getY(0), Math.fround((3 - 0.5) / (3 + 0.5)));
  draw(3);
  assert.deepEqual([...recall.array], [0, 1, -1]);
  assert.deepEqual([...branches.array], [0.5, 0.5, 0.5, 1, 0.5, -1]);
  const { quads, profiles, spans } = drawing.links;
  assert.deepEqual([...quads.attributes.recallPair.array], [1, -1]);
  assert.ok(spans.instanceCount > 0);
  const pairs = spans.attributes.recallPair;
  for (let i = 0; i < spans.instanceCount; i++) {
    assert.equal(pairs.getX(i), Math.fround(1 - 2 * profiles[0][5 * i]));
    assert.equal(pairs.getY(i), Math.fround(1 - 2 * profiles[0][5 * i + 5]));
  }
  memory.running = false;
  draw(3);
  for (const attr of [recall, branches, quads.attributes.recallPair, pairs])
    assert.ok(attr.array.every(v => v === 0), 'stopped playback clears the entire response');
});

test('buds along the optical axis share maximum contact gain but differ in focus', () => {
  const camera = new PerspectiveCamera(), width = 800, height = 520;
  const frame = { width, height, ratio: 2 };
  for (const [yaw, tilt] of [[0, 0], [0.22, 0.075], [1.8, -1.4]]) {
    const scale = frameCamera(camera, width, height, yaw, tilt);
    const bounds = focusBounds(frame, camera, scale);
    const axis = camera.position.clone().normalize();
    const dots = [-1, 0, 1].map((side, node) => {
      const position = axis.clone().multiplyScalar(side * 1.25 * bounds.outer);
      near(focusAmount(position.length(), bounds), side === 0 ? 0 : 0.87);
      const p = position.project(camera);
      near(p.x, 0);
      near(p.y, 0);
      assert.ok(Math.abs(p.z) < 1);
      return { node, x: (p.x + 1) * width / 2, y: (1 - p.y) * height / 2, radius: 2 };
    });
    const { levels } = circleContacts()(frame, dots);
    for (const { node } of dots) near(levels.get(node), 1);
  }
});

// At a silhouette the sight line is tangent to the sphere. Measure
// its closest approach to the origin using the actual projection.
function tangent(camera, width, radius) {
  const raycaster = new Raycaster();
  raycaster.setFromCamera({ x: 2 * radius / width, y: 0 }, camera);
  return raycaster.ray.distanceToPoint(new Vector3());
}

test('both spheres match perspective tangencies across resize, camera orbit and pixel density', () => {
  const camera = new PerspectiveCamera();
  for (const [width, height] of [[1440, 810], [393, 852], [700, 700]]) {
    for (const [yaw, tilt, ratio] of [[0, 0, 1], [1.5, 1.1, 1.5], [4, -0.7, 2]]) {
      const frame = { width, height, ratio };
      const scale = frameCamera(camera, width, height, yaw, tilt);
      frame.focusCircle = focusCircle(frame, camera, scale);
      const { inner, outer } = focusBounds(frame, camera, scale);
      near(inner, outer / Math.SQRT2);
      near(inner, tangent(camera, width, circleRadius(frame)));
      near(outer, tangent(camera, width, shadowRadius(width, height)));
    }
  }
});

test('both boundaries use the full viewport when the footer crops the canvas', () => {
  const anchors = sphereAnchors(state.vortex.roots);
  const camera = new PerspectiveCamera(), viewport = { width: 1280, height: 720 };
  const frame = { width: viewport.width, height: 612, ratio: 2 };
  const scale = frameCamera(camera, frame.width, frame.height, 0.22, 0.075);
  const fallback = focusBounds(frame, camera, scale);
  const { radius, positions } = anchors(viewport, camera, scale, 1.2);
  frame.focusCircle = focusCircle(viewport, camera, scale);
  const bounds = focusBounds({ ...frame, sphereRadius: radius }, camera, scale);
  near(bounds.inner, radius / Math.SQRT2);
  near(bounds.inner, tangent(camera, frame.width, circleRadius(frame)));
  assert.ok(bounds.inner > fallback.inner);
  near(bounds.outer, radius);
  assert.ok(bounds.outer > fallback.outer);
  for (let i = 0; i < positions.length; i += 3) {
    const d = Math.hypot(positions[i], positions[i + 1], positions[i + 2]);
    near(d, bounds.outer);
    near(focusAmount(d, bounds), 0.87);
  }
});

test('the lensed production circle contains nearly sharp buds and fully blurred ones at both depths', t => {
  const trace = spatialTrace(growthTrace(treeField(state)));
  const flow = rotationFlow(trace, { gravityStrength }), drawing = drawingGeometry(trace);
  t.after(drawing.dispose);
  // Five right-arrow taps from the initial view.
  const camera = new PerspectiveCamera(), width = 800, height = 520;
  const scale = frameCamera(camera, width, height, 0.47, 0.075);
  const viewport = { width, height: 600 };
  const { radius, positions } = sphereAnchors(state.vortex.roots)(viewport, camera, scale);
  const frame = { width, height, sphereRadius: radius, ratio: 1, focusCircle: focusCircle(viewport, camera, scale) };
  flow.pin(positions);
  const cut = visibleAt(trace, trace.duration);
  drawing.projection.frame(width, height, camera, scale, flow.gravityAt(cut), circleRadius(frame));
  drawing.update(cut, true, flow);
  const bounds = focusBounds(frame, camera, scale);
  const dots = drawing.projection.visible();
  const { levels } = circleContacts()(frame, dots);
  for (const { i, node } of dots) assert.equal(drawing.contacts.has(i), levels.has(node));
  const axis = camera.position.clone().normalize(), p = new Vector3();
  const contacts = [...levels.keys()].map(node => {
    drawing.position(node, p);
    return { depth: p.dot(axis), blur: focusAmount(p.length(), bounds) };
  });
  assert.ok(contacts.some(b => b.blur < 0.14));
  for (const sign of [-1, 1])
    assert.ok(contacts.some(b => sign * b.depth > radius && b.blur === 0.87));
});

test('accelerating the sphere moves every root and the outer focus boundary together', () => {
  const camera = new PerspectiveCamera(), anchors = sphereAnchors(state.vortex.roots);
  for (const [width, height] of [[1440, 810], [393, 852], [700, 700]]) {
    const frame = { width, height };
    const scale = frameCamera(camera, width, height, 0.22, 0.075);
    const rest = focusBounds(frame, camera, scale);
    for (const orbitFraction of [0.25, 0.75, 1 - 1e-8, 1, 0.5, 0]) {
      const { positions, radius } = anchors(frame, camera, scale, 0.4, orbitFraction);
      const bounds = focusBounds({ ...frame, orbitFraction }, camera, scale);
      near(bounds.inner, rest.inner);
      near(radius, rest.outer / Math.sqrt(1 + orbitFraction ** 2));
      near(bounds.outer, radius);
      if (orbitFraction === 1) assert.equal(radius, bounds.inner);
      else assert.ok(radius > bounds.inner);
      near(focusAmount(0, bounds), 0);
      near(focusAmount(bounds.inner / 2, bounds), 0.13 * 23 / 2048);
      for (let i = 0; i < positions.length; i += 3) {
        const x = positions[i], y = positions[i + 1], z = positions[i + 2];
        const r = Math.hypot(x, y, z);
        near(r, radius);
        near(focusAmount(r, bounds), 0.87);
        near(focusAmount(Math.hypot(Math.fround(x), Math.fround(y), Math.fround(z)), bounds), 0.87);
      }
    }
  }
});

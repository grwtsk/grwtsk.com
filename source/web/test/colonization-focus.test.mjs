import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PerspectiveCamera, Raycaster, Vector3, Vector4 } from 'three';
import { frameCamera } from '../src/colonization/camera.js';
import { focusCircle, shadowRadius, sphereAnchors, zeroDisplayRadius } from '../src/colonization/circle.js';
import { circleContacts, circleRadius } from '../src/colonization/circular-contact.js';
import { gravityStrength } from '../src/colonization/dynamics.js';
import { treeField } from '../src/colonization/field.js';
import { rotationFlow } from '../src/colonization/flow.js';
import { focusAmount, focusBounds } from '../src/colonization/focus.js';
import { drawingGeometry, projectedRenderer } from '../src/colonization/render.js';
import { projectZero, sphereSilhouettes } from '../src/colonization/spheres.js';
import { spatialTrace } from '../src/colonization/spatial.js';
import { growthTrace, visibleAt } from '../src/colonization/trace.js';

const state = JSON.parse(readFileSync(new URL('../.generated/colony.json', import.meta.url), 'utf8'));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} differs from ${b}`);

test('the offline gain model uses parameters 0.13 and 0.87 at the two world-space boundaries', () => {
  const bounds = { inner: 0.05, outer: 0.45 };
  const attenuation = d => focusAmount(d, bounds);
  const { inner, outer } = bounds;
  near(attenuation(0), 0);
  // Halfway to the inner silhouette the smoothstep input is only 1/16.
  near(attenuation(inner / 2), 0.13 * 23 / 2048);
  near(attenuation(inner), 0.13);
  near(attenuation(inner + (outer - inner) / 4), 0.13 + 0.74 * 5 / 32);
  near(attenuation((inner + outer) / 2), 0.5);
  near(attenuation(outer), 0.87);
  near(attenuation(2 * outer), 0.87);
  let previous = attenuation(0);
  for (let i = 1; i <= 256; i++) {
    const current = attenuation(i * outer / 256);
    assert.ok(current > previous && current <= 0.87);
    previous = current;
  }
  // Both one-sided derivatives vanish at each transition.
  const h = inner * 1e-8;
  for (const edge of [inner, outer]) for (const sign of [-1, 1])
    assert.ok(Math.abs(attenuation(edge + sign * h) - attenuation(edge)) / h < 1e-5);
});

test('offline gain modulation by recall preserves both the center and the outer boundary', () => {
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

test('Canvas paints each silhouette directly, including at depths beyond the zero sphere', t => {
  const nodes = [
    { position: [0, 0, 0], parent: -1, birth: 0 },
    ...[-1, 0, 1].map(z => ({ position: [0.1 * z, 0.05, z], parent: 0, birth: 1 })),
  ];
  const trace = {
    roots: 1, nodes, targets: [], duration: 1, weightUnit: 1,
    votes: nodes.map(() => [{ weight: 1 }]),
    limbs: nodes.slice(1).map(({ position, birth }) => ({ start: nodes[0].position, end: position, birth })),
  };
  const fills = [], ctx = {
    setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, bezierCurveTo() {}, stroke() {},
    arc(x, y, radius) { this.radius = radius; },
    fill() { fills.push([this.radius, this.globalAlpha]); },
    drawImage() { assert.fail('unexpected compositing pass'); },
    set filter(value) { assert.fail('unexpected filter ' + value); },
  };
  ctx.canvas = { getContext: () => ctx, ownerDocument: {
    createElement() { assert.fail('unexpected offscreen canvas'); },
  } };
  const renderer = projectedRenderer(ctx.canvas, trace);
  t.after(renderer.dispose);
  const camera = new PerspectiveCamera(), frame = { width: 800, height: 520, ratio: 2, dark: true };
  const scale = frameCamera(camera, frame.width, frame.height, 0, 0);
  assert.ok(focusBounds(frame, camera, scale).outer < 1);
  renderer.draw(frame, camera, visibleAt(trace, 1), scale);
  const dots = renderer.visible().sort((a, b) => b.depth - a.depth);
  assert.equal(dots.length, 3);
  assert.deepEqual(fills, dots.map(({ radius }) => [radius, 1]));
});

test('buds along the optical axis share maximum contact at every depth', () => {
  const camera = new PerspectiveCamera(), width = 800, height = 520;
  const frame = { width, height, ratio: 2 };
  for (const [yaw, tilt] of [[0, 0], [0.22, 0.075], [1.8, -1.4]]) {
    const scale = frameCamera(camera, width, height, yaw, tilt);
    const bounds = focusBounds(frame, camera, scale);
    const axis = camera.position.clone().normalize();
    const dots = [-1, 0, 1].map((side, node) => {
      const position = axis.clone().multiplyScalar(side * 1.25 * bounds.outer);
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

test('the red disk holds 1/φ of the full viewport while the blue disk follows the bud camera', () => {
  const center = new Vector3(0.5, -0.8, 0.3);
  const camera = new PerspectiveCamera(), ray = new Raycaster();
  const phi = (1 + Math.sqrt(5)) / 2;
  for (const [width, height, footer] of [[910, 640, 80], [390, 782, 62], [1440, 490, 80]]) {
    const viewport = { width, height: height + footer };
    const zeroPixels = zeroDisplayRadius(width, viewport.height);
    for (const [yaw, tilt, zoom] of [[0, 0, 1], [1.2, 0.6, 8], [-2, 1.8, 0.25]]) {
      camera.zoom = zoom;
      const scale = frameCamera(camera, width, height, yaw, tilt);
      const circle = focusCircle(viewport, camera, scale);
      circle.pixels *= zoom;
      camera.position.add(center);
      camera.updateMatrixWorld();
      const { zero, focal } = sphereSilhouettes({ width, height, focusCircle: circle, zeroPixels });
      assert.deepEqual([zero.x, zero.y, zero.rx, zero.ry], [width / 2, height / 2, zeroPixels, zeroPixels]);
      near(Math.PI * zero.rx * zero.ry / (width * viewport.height), 1 / phi);
      assert.deepEqual([focal.x, focal.y, focal.rx, focal.ry], [width / 2, height / 2, circle.pixels, circle.pixels]);
      for (let i = 0; i < 12; i++) {
        const x = Math.cos(Math.PI * i / 6), y = Math.sin(Math.PI * i / 6);
        ray.setFromCamera({ x: 2 * x * focal.rx / width, y: 2 * y * focal.ry / height }, camera);
        near(ray.ray.distanceToPoint(center), circle.radius);
        // A transported direction tangent to the reference sphere lands
        // on the red rim even after translating and zooming the bud camera.
        const r = Math.sqrt(1 - zero.k ** 2);
        const p = new Vector4(r * x, r * y, zero.k, 0).applyMatrix4(camera.matrixWorld);
        projectZero(p, camera.matrixWorldInverse, zero);
        near((p.x - zero.x) / zeroPixels, x);
        near((p.y - zero.y) / zeroPixels, -y);
      }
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

test('the lensed production circle detects buds inside and beyond both sides of the zero sphere', t => {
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
  const dots = drawing.projection.visible();
  const { levels } = circleContacts()(frame, dots);
  for (const { i, node } of dots) assert.equal(drawing.contacts.has(i), levels.has(node));
  const axis = camera.position.clone().normalize(), p = new Vector3();
  const contacts = [...levels.keys()].map(node => {
    drawing.position(node, p);
    return { depth: p.dot(axis), distance: p.length() };
  });
  assert.ok(contacts.some(b => b.distance < radius));
  for (const sign of [-1, 1])
    assert.ok(contacts.some(b => sign * b.depth > radius));
});

test('accelerating the sphere keeps every root on its contracting surface', () => {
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

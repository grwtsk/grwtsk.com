import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { frameCamera } from '../src/colonization/camera.js';
import { circleAnchors, referenceRadius } from '../src/colonization/circle.js';
import { bankField } from '../src/colonization/field.js';
import { projectBank } from '../src/colonization/compile.js';

const labels = [2, 3, 5, 7, 11, 13, 17];
function paired(rows) {
  const counts = labels.map((_, i) => rows.filter(row => row.includes(i)).length);
  return projectBank({
    primes: labels, counts, heights: rows.map((_, i) => i + 1),
    offsets: Uint32Array.from({ length: rows.length + 1 }, (_, i) => 2 * i),
    picks: Uint8Array.from(rows.flat()),
  });
}
const ring = labels.map((_, i) => [i, (i + 1) % labels.length]);
const state = paired([...ring, ...ring]);
const { roots } = bankField(state);
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-11);

test('changing contact multiplicities and wiring does not move the vortex marks', () => {
  const chords = ring.map(([i]) => [i, (i + 2) % labels.length]);
  const altered = paired([...chords, ...chords, ...chords]);
  assert.notDeepEqual(altered.support, state.support);
  assert.notDeepEqual(bankField(altered).attractors, bankField(state).attractors);
  assert.deepEqual(altered.vortex, state.vortex);
});

test('the projected flow makes one positive turn per 2π / ω seconds', () => {
  const anchors = circleAnchors(roots), camera = new PerspectiveCamera();
  const scale = frameCamera(camera, 800, 800, 0, 0);
  const sample = t => anchors({ width: 800, height: 800 }, camera, scale, state.vortex.spin * t).slice();
  const period = 2 * Math.PI / state.vortex.spin;
  const start = sample(0), quarter = sample(period / 4), full = sample(period);
  for (let j = 0; j < start.length; j += 3) {
    near(quarter[j], -start[j + 1]);
    near(quarter[j + 1], start[j]);
    near(quarter[j + 2], 0);
    near(full[j], start[j]);
    near(full[j + 1], start[j + 1]);
  }
});

test('the camera keeps every spectral angle through an orbit and resize', () => {
  const anchors = circleAnchors(roots), camera = new PerspectiveCamera();
  for (const [width, height, yaw, tilt] of [[390, 740, 1.2, -1.1], [1440, 800, -0.8, 2.1]]) {
    const scale = frameCamera(camera, width, height, yaw, tilt);
    const positions = anchors({ width, height }, camera, scale);
    for (const [i, [x, y]] of roots.entries()) {
      const point = new Vector3().fromArray(positions, 3 * i).project(camera);
      near(point.x * width / 2, x * Math.sqrt(width * height));
      near(point.y * height / 2, y * Math.sqrt(width * height));
      near(point.z, new Vector3().project(camera).z);
    }
  }
});

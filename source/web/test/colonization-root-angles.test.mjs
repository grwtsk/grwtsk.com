import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { frameCamera } from '../src/colonization/camera.js';
import { sphereAnchors, sphereDirections } from '../src/colonization/circle.js';
import { bankField } from '../src/colonization/field.js';
import { projectBank } from '../src/colonization/compile.js';
import { zeroVortex } from '../src/colonization/zero-vortex.js';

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

test('rewiring the same zeros changes the channel angles and preserves the global current', () => {
  const chords = ring.map(([i]) => [i, (i + 2) % labels.length]);
  const altered = paired([...chords, ...chords]);
  assert.notDeepEqual(altered.support, state.support);
  assert.notDeepEqual(bankField(altered).attractors, bankField(state).attractors);
  assert.deepEqual(altered.vortex.zeros, state.vortex.zeros);
  assert.equal(altered.vortex.spin, state.vortex.spin);
  assert.notDeepEqual(bankField(altered).roots, roots);
});

test('the sphere makes one turn per 2π / ω seconds at fixed latitude', () => {
  const anchors = sphereAnchors(state.vortex.roots), camera = new PerspectiveCamera();
  const scale = frameCamera(camera, 800, 800, 0, 0);
  const sample = t => anchors({ width: 800, height: 800 }, camera, scale, state.vortex.spin * t).positions.slice();
  const period = 2 * Math.PI / state.vortex.spin;
  const start = sample(0), quarter = sample(period / 4), full = sample(period);
  for (let j = 0; j < start.length; j += 3) {
    near(quarter[j], -start[j + 1]);
    near(quarter[j + 1], start[j]);
    near(quarter[j + 2], start[j + 2]);
    near(full[j], start[j]);
    near(full[j + 1], start[j + 1]);
  }
});

test('latitude ranks normalized phase concentration and treats ties symmetrically', () => {
  const marks = [
    { x: 1, y: 0, sumX: 0, sumY: 2, count: 4 },
    { x: 0, y: 1, sumX: 3, sumY: 4, count: 5 },
    { x: -1, y: 0, sumX: 3, sumY: 4, count: 10 },
    { x: 0, y: -1, sumX: 1, sumY: 0, count: 5 },
  ];
  const axes = sphereDirections(marks);
  assert.deepEqual(axes.map(p => p[2]), [0, 0.75, 0, -0.75]);
  assert.deepEqual(sphereDirections(marks.toReversed()).reverse(), axes);
  for (const p of axes) near(Math.hypot(...p), 1);
  assert.throws(() => sphereDirections([{ ...marks[0], count: 0 }]), RangeError);
  assert.throws(() => sphereDirections([{ ...marks[0], x: 0 }]), RangeError);
});

test('the camera orbits a fixed world frame and swaps near and far hemispheres', () => {
  const anchors = sphereAnchors(state.vortex.roots), camera = new PerspectiveCamera();
  const origin = new Vector3();
  for (const [width, height] of [[390, 740], [1440, 800]]) {
    const sample = yaw => {
      const scale = frameCamera(camera, width, height, yaw, 0);
      const { positions, radius } = anchors({ width, height }, camera, scale);
      return roots.map((_, i) => {
        const axis = new Vector3().fromArray(positions, 3 * i).divideScalar(radius);
        const depth = axis.dot(camera.position);
        const projected = axis.clone().multiplyScalar(radius).project(camera);
        assert.equal(Math.sign(origin.clone().project(camera).z - projected.z), Math.sign(depth));
        return { axis, depth, x: projected.x };
      });
    };
    const front = sample(0.8), back = sample(0.8 + Math.PI);
    for (let i = 0; i < roots.length; i++) {
      near(front[i].axis.distanceTo(back[i].axis), 0);
      near(front[i].depth, -back[i].depth);
    }
    assert.ok(front.some(({ x }, i) => Math.abs(x - back[i].x) > 0.1));
  }
});

function oneChannel(heights) {
  return zeroVortex({ heights, primes: [2],
    offsets: heights.map((_, i) => i).concat(heights.length),
    picks: heights.map(() => 0) }, [0]);
}

test('quarter turns, reverse turns and balanced turns set the signed vortex clock', () => {
  const forward = oneChannel([0, Math.PI / 2, Math.PI]);
  const reverse = oneChannel([0, 3 * Math.PI / 2, 3 * Math.PI]);
  const balanced = oneChannel([0, Math.PI / 2, 2 * Math.PI]);
  near(forward.zeros.current, 1);
  near(reverse.zeros.current, -1);
  near(forward.spin, forward.primeSpin);
  near(reverse.spin, -forward.primeSpin);
  near(balanced.spin, 0);
  assert.deepEqual(forward, oneChannel([Math.PI, 0, Math.PI / 2]));
  assert.throws(() => oneChannel([0, Math.PI]), /Undefined zero phase/);
  assert.throws(() => oneChannel([0, Infinity]), /Invalid ordinate/);
  assert.throws(() => oneChannel([0]), /requires two/);
});

test('a common phase shift rotates the roots and preserves the speed', () => {
  const heights = [0, 0.4, 0.8, 1.1];
  const before = oneChannel(heights);
  const after = oneChannel(heights.map(x => x + Math.PI / 2));
  near(after.roots[0].x, -before.roots[0].y);
  near(after.roots[0].y, before.roots[0].x);
  near(after.spin, before.spin);
  near(Math.hypot(after.roots[0].x, after.roots[0].y), 1);
});

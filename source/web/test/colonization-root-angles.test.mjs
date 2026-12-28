import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { frameCamera } from '../src/colonization/camera.js';
import { circleAnchors, referenceRadius } from '../src/colonization/circle.js';
import { bankField } from '../src/colonization/field.js';
import { collisionFrame } from '../src/colonization/laplacian.js';
import { encodeRootAxes, rootAxes } from '../src/colonization/root-angles.js';
import { pairsOf, pairSlot } from '../src/colonization/space.js';

// A small bank where rows select a pair. Give each pair a different
// multiplicity, so that it makes its own collision group.
const labels = [2, 3, 5, 7, 11, 13, 17];
const width = labels.length;
const links = Uint8Array.from({ length: pairsOf(width) }, (_, i) => i + 2);
const counts = Array.from(links, () => new Uint32Array(width));
for (let i = 0; i < width; i++) for (let j = 0; j < i; j++) {
  const k = pairSlot(i, j);
  counts[k][i] = counts[k][j] = links[k];
}
const primes = labels.map((p, i) => {
  const m = counts.reduce((total, row) => total + row[i], 0);
  const shared = counts.reduce((sum, row) => sum + pairsOf(row[i]), 0);
  return [p, m, [pairsOf(m) - shared, shared, 0]];
});
const bits = Buffer.alloc(Math.ceil(links.length * width / 8));
counts.flatMap(row => [...row]).forEach((n, i) => { if (n) bits[i >>> 3] |= 1 << (i & 7); });
const state = {
  primes, groups: Array.from(links, n => [n - 1, n]), ordinates: links.reduce((a, b) => a + b),
  incidence: bits.toString('base64'), support: { base: 0, bits: 8, data: Buffer.from(links).toString('base64') },
  axes: encodeRootAxes(primes, links, counts),
};
const { roots, attractors } = bankField(state);
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-11);

test('the root angle is the direction from the global to the local source mean', () => {
  const { coordinates } = collisionFrame(attractors);
  const global = [0, 1].map(k => primes.reduce((s, [p, n]) => s + n * coordinates.get(p)[k], 0)
    / (2 * state.ordinates));
  for (const [i, [x, y, z]] of roots.entries()) {
    const pair = labels.filter((_, j) => counts[i][j]);
    const [a, b] = global.map((g, k) => pair.reduce((s, p) => s + coordinates.get(p)[k], 0) / 2 - g);
    const norm = Math.hypot(a, b);
    near(x, referenceRadius * a / norm);
    near(y, referenceRadius * b / norm);
    assert.equal(z, 0);
  }
  const angles = roots.map(([x, y]) => Math.atan2(y, x)).sort((a, b) => a - b);
  assert.ok(angles.some((a, i) => i && Math.abs(a - angles[i - 1] - 2 * Math.PI / angles.length) > 1e-3));
});

test('group multiplicity distinguishes roots with identical prime support', () => {
  const rows = [
    labels.map((_, i) => i + 1),
    labels.map((_, i) => width - i),
    primes.map(([, n]) => n - width - 1),
  ];
  assert.ok(rows.every(row => row.every(n => n > 0)));
  const [a, b, c] = rootAxes(primes, links, rows);
  assert.notDeepEqual(a, b);
  rows[0][0]++;
  rows[1][0]--;
  const changed = rootAxes(primes, links, rows);
  assert.notDeepEqual(changed[0], a);
  assert.notDeepEqual(changed[1], b);
  assert.deepEqual(changed[2], c);
});

test('angles follow their collision groups through permutations and prime renaming', () => {
  const order = [2, 6, 1, 0, 4, 5, 3];
  const other = new Uint8Array(links.length);
  for (let i = 0; i < width; i++) for (let j = 0; j < i; j++)
    other[pairSlot(i, j)] = links[pairSlot(order[i], order[j])];
  const renamed = order.map((i, j) => [labels[j], ...primes[i].slice(1)]);
  const rows = counts.toReversed().map(row => order.map(i => row[i]));
  assert.deepEqual(rootAxes(renamed, other, rows), rootAxes(primes, links, counts).toReversed());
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

test('missing, collapsed and repeated directions never receive a synthetic angular rank', () => {
  assert.throws(() => bankField({ ...state, axes: undefined }), /Missing spectral/);
  assert.throws(() => bankField({ ...state, axes: '' }), /Invalid root axes/);
  assert.throws(() => bankField({ ...state, axes: Buffer.alloc(16 * counts.length).toString('base64') }),
    /Invalid root direction/);
  assert.throws(() => rootAxes(primes, links, [primes.map(([, m]) => m)]), /Ambiguous spectral/);
  assert.throws(() => rootAxes(primes, links, [counts[0], counts[0]]), /Coincident spectral/);
  assert.throws(() => rootAxes(primes, links, counts.slice(1)), /Inconsistent root/);
});

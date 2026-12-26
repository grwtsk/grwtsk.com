import assert from 'node:assert/strict';
import test from 'node:test';
import { camera, helix, opacity, pitch, project, tau } from '../src/chamber/helix.js';

function close(a, b) {
  assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
}
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const sub = (a, b) => a.map((x, i) => x - b[i]);

test('the cylinder has unit radius, fixed pitch and an orthonormal frame', () => {
  close(pitch, (Math.sqrt(5) - 1) / 2);
  for (let i = -400; i <= 400; i++) {
    const t = i / 88;
    const p = helix(t), q = helix(t + 1);
    close(Math.hypot(p[0], p[1]), 1);
    close(q[0], p[0]);
    close(q[1], p[1]);
    close(q[2] - p[2], pitch);
    const tangent = [-tau * p[1], tau * p[0], pitch];
    const n = sub(helix(t, 1), p), b = sub(helix(t, 0, 1), p);
    close(dot(n, n), 1);
    close(dot(b, b), 1);
    close(dot(n, b), 0);
    close(dot(tangent, n), 0);
    close(dot(tangent, b), 0);
    close(opacity(t), opacity(-t));
    assert.ok(opacity(Math.abs(t)) > opacity(1 + Math.abs(t)));
  }
  close(opacity(0), 1);
});

test('off-axis projection uses actual depth and preserves the frame on rotation and resize', () => {
  const v = camera(800, 600, 0, 0.5);
  const axes = [v.x, v.y, v.z].map(row => row.slice(0, 3));
  close(Math.hypot(...axes[0]), Math.hypot(...axes[1]));
  close(Math.hypot(...axes[2]), 1);
  close(dot(axes[0], axes[1]), 0);
  close(dot(axes[2], axes[1]), 0);
  close(dot(axes[0], axes[2]), 0);
  assert.equal(project(v, v.eye), null);
  const a = project(v, helix(0.25)), b = project(v, helix(0.25), 1);
  assert.ok(b.z > a.z);
  assert.ok(Math.abs(a.x * b.y - a.y * b.x) > 1, 'parallax across successive turns');
  const far = project(v, helix(0.25).map((x, i) => 2 * x - v.eye[i]));
  close(a.x, far.x);
  close(a.y, far.y);
  close(2 * a.z, far.z);
  const rotated = project(camera(600, 800, 22, 0.5), helix(0.25));
  close(rotated.x, -a.y);
  close(rotated.y, a.x);
  close(rotated.z, a.z);
});

test('the eye travels one pitch and rolls one key per crossing, including the roll seam', () => {
  for (const turn of [0, 0.34, 25, 87, 175, 66_020]) {
    const start = camera(850, 350, turn, 0);
    const end = camera(850, 350, turn, 1);
    const next = camera(850, 350, turn + 1, 0);
    close(end.eye[2] - start.eye[2], pitch);
    close(Math.sin(end.roll - start.roll), Math.sin(tau / 88));
    close(Math.cos(end.roll - start.roll), Math.cos(tau / 88));
    for (let i = 0; i < 88; i++) {
      const p = helix(i / 88 - 0.5, 0.03, -0.05);
      const a = project(end, p, 1), b = project(next, p);
      for (const axis of ['x', 'y', 'z']) close(a[axis], b[axis]);
    }
  }
  assert.deepEqual(camera(600, 800, 41, 1, true), camera(600, 800, 0, 0, true));
});

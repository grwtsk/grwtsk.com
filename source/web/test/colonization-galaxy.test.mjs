import assert from 'node:assert/strict';
import test from 'node:test';
import { createGalaxy } from '../src/colonization/galaxy.js';

const near = (a, b, tol = 1e-12) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);
const still = [0, 0, 0], radius = 0.4;
const trace = (tips = [[0.5, 0, 1]]) => ({
  roots: 1,
  nodes: [{ parent: -1 }, { parent: 0, position: [0, 1, 0] },
    ...tips.map(([x, y]) => ({ parent: 1, position: [x, y, 0] }))],
  votes: [[], [{ weight: 1000 }], ...tips.map(([, , weight]) => [{ weight }])],
});

function point(disk, r, angle = 0, z = 0) {
  const out = [];
  disk.map(r * Math.cos(angle), r * Math.sin(angle), z, out, 0);
  return out;
}
const length = ([x, y]) => Math.hypot(x, y);
const turn = ([x, y], [u, v]) => Math.atan2(x * v - y * u, x * u + y * v);

test('the speed ramp compresses height smoothly and unwinds to the original 3D trace at rest', () => {
  const galaxy = createGalaxy(trace(), 1);
  const sample = speed => galaxy.update(speed, radius, still, 0);
  const rest = sample(0);
  assert.equal(rest.map, undefined);
  assert.equal(rest.thickness, 1);
  const nearRest = point(sample(1e-8), 0.5, 0, 0.5);
  near(nearRest[0], 0.5);
  near(nearRest[1], 0);
  near(nearRest[2], 0.5);
  const speeds = [0.25, 0.5, 0.75, 1];
  let previous = 1;
  const positions = speeds.map(speed => {
    const disk = sample(speed), p = point(disk, 0.5, 0, 0.5);
    assert.ok(disk.thickness > 0 && disk.thickness < previous);
    near(p[2] / length(p), disk.thickness);
    near(point(disk, 0.5, 0, -0.5)[2], -p[2]);
    previous = disk.thickness;
    return p;
  });
  for (let i = speeds.length - 1; i >= 0; i--)
    assert.deepEqual(point(sample(speeds[i]), 0.5, 0, 0.5), positions[i]);
  assert.deepEqual(sample(0), rest);
});

test('the core has finite height and a smooth isotropic limit on the rotation axis', () => {
  const disk = createGalaxy(trace(), 1).update(1, radius, still, 0);
  const center = point(disk, 0, 0, 1);
  near(length(center), 0);
  assert.ok(center[2] > 0 && center[2] < length(point(disk, 1)));
  const r = 1e-9, x = point(disk, r), y = point(disk, r, Math.PI / 2);
  near(length(x) / r, length(point(disk, 1)));
  near(length(x) / length(y), 1);
  near(turn(x, y), Math.PI / 2);
  near(turn(x, point(disk, r / 2)), 0);
});

test('inner rings lead the rim with opposite handedness for opposite vortex spins', () => {
  const disks = [1, -1].map(spin => createGalaxy(trace(), spin).update(1, radius, still, 0));
  let previous = disks.map(d => point(d, 1)), winding = 0;
  for (let i = 1; i <= 64; i++) {
    const next = disks.map(d => point(d, 2 ** (-i / 4)));
    const delta = turn(previous[0], next[0]);
    assert.ok(delta > 0 && length(next[0]) < length(previous[0]));
    near(turn(previous[1], next[1]), -delta);
    winding += delta;
    previous = next;
  }
  near(winding, 2 * Math.PI, 1e-6);
});

test('the mass quadrupole sets two opposite concentrations without folding an annulus', () => {
  // The two tip moments are 1 and 1.5i. The heavy interior joint must be ignored.
  const tips = [[0.5, 0, 4], [0.5, 0.5, 3]];
  const axis = Math.atan2(1.5, 1) / 2;
  for (const order of [tips, tips.toReversed()]) {
    const disk = createGalaxy(trace(order), 1).update(1, radius, still, 0);
    const ring = a => point(disk, 0.75, axis + a);
    const angle = Math.PI / 6;
    for (const half of [0, Math.PI]) {
      const spread = turn(ring(half), ring(half + angle));
      assert.ok(spread > 0 && spread < angle);
      near(turn(ring(half - angle), ring(half)), spread);
      assert.ok(turn(ring(half + Math.PI / 2), ring(half + Math.PI / 2 + angle)) > angle);
    }
    let total = 0;
    for (let i = 0; i < 32; i++) {
      const a = i * Math.PI / 16, delta = turn(ring(a), ring(a + Math.PI / 16));
      assert.ok(delta > 0);
      near(length(ring(a)), length(ring(0)));
      near(Math.abs(turn(ring(a), ring(a + Math.PI))), Math.PI);
      total += delta;
    }
    near(total, 2 * Math.PI);
  }
});

test('phase follows signed travel on the steering axis at every frame rate and resets at rest', () => {
  const omega = [3, 4, 0], time = 1.5, phase = 5 * time;
  for (const steps of [1, 45, 90, 180]) {
    const galaxy = createGalaxy(trace(), 1);
    const read = () => galaxy.update(1, radius, still, 0);
    const start = point(read(), 1, 0.4);
    for (let i = 0; i < steps; i++) galaxy.update(1, radius, omega, time / steps);
    const end = point(read(), 1, 0.4 + phase);
    near(turn(start, end), phase - 2 * Math.PI);
    galaxy.update(1, radius, [4, -3, 0], 1);
    near(turn(end, point(read(), 1, 0.4 + phase)), 0);
    galaxy.update(1, radius, [-3, -4, 0], time);
    near(turn(start, point(read(), 1, 0.4)), 0);
    galaxy.update(1, radius, omega, 0.1);
    galaxy.update(0, radius, still, 0);
    near(turn(start, point(read(), 1, 0.4)), 0);
  }
});

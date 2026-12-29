import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferAttribute, BufferGeometry, Color, PerspectiveCamera, Vector3 } from 'three';
import { pointLights } from '../src/colonization/point-lights.js';

// Two identical pairs. Changing one phase in each pair can move the
// constructive region without changing total energy or source positions.
function fixture(t, axis = 0) {
  const lamps = pointLights(), points = new BufferGeometry();
  const positions = new Float32Array(15), emitters = [];
  const radius = 0.02;
  for (let i = 1; i <= 4; i++) {
    positions[3 * i + axis] = i <= 2 ? -0.65 : 0.65;
    emitters[i] = { radius, steady: 1, power: 1, color: new Color(1, 1, 1), phase: [1, 0] };
  }
  points.setAttribute('position', new BufferAttribute(positions, 3));
  points.setAttribute('radiance', new BufferAttribute(new Float32Array(positions.length), 3));
  const drawing = { light: { emitters, restingVolume: 4 * (2 * radius) ** 3 },
    points, contacts: new Set() };
  const camera = new PerspectiveCamera(60, 1);
  camera.position.z = 3;
  function draw(left, right, count = 4) {
    emitters[2].phase[0] = left;
    emitters[4].phase[0] = right;
    points.setDrawRange(1, count);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    lamps.update(drawing, true, 512, 512, camera);
    return lamps.ambient.intensity;
  }
  function sample(position, offset = 0) {
    const xyz = [0, offset, 0];
    xyz[axis] = position;
    const value = lamps.ambient.userData.sample(...xyz);
    assert.ok(Number.isFinite(value) && value >= 0);
    return value;
  }
  t.after(() => { lamps.dispose(); points.dispose(); });
  return { draw, sample, camera };
}

test('coincident opposite phases cancel the diffuse field away from the sources too', t => {
  const { draw, sample } = fixture(t);
  draw(1, 1);
  const bright = sample(-0.65);
  assert.ok(bright > 0);
  // This receiver lies beyond the direct support of either pair.
  assert.ok(sample(-0.65, 0.09) > 0);
  draw(-1, -1);
  for (const x of [-0.65, 0, 0.65]) {
    assert.ok(sample(x) < bright * 1e-9);
    assert.ok(sample(x, 0.09) < bright * 1e-9);
  }
});

test('exchanging phase signs reverses local brightness at fixed total energy', t => {
  const { draw, sample } = fixture(t);
  const total = draw(1, -1);
  const left = sample(-0.65), right = sample(0.65);
  assert.ok(total > 0 && left > right);
  assert.ok(sample(-0.65, 0.09) > sample(0.65, 0.09));
  assert.ok(Math.abs(draw(-1, 1) - total) < total * 1e-10);
  assert.ok(sample(-0.65) < left && sample(0.65) > right);
  assert.ok(sample(-0.65, 0.09) < sample(0.65, 0.09));
});

test('depth distinguishes overlapping projections and orbit leaves the world field intact', t => {
  const { draw, sample, camera } = fixture(t, 2);
  draw(1, -1);
  const screen = z => new Vector3(0, 0, z).project(camera).toArray().slice(0, 2);
  assert.deepEqual(screen(-0.65), screen(0.65));
  const read = () => [-0.65, -0.35, 0, 0.35, 0.65].map(z => sample(z));
  const before = read();
  assert.ok(before[0] > before.at(-1));
  camera.position.set(3, 0, 0);
  camera.lookAt(0, 0, 0);
  camera.zoom = 1.5;
  draw(1, -1);
  assert.notDeepEqual(screen(-0.65), screen(0.65));
  assert.deepEqual(read(), before);
});

test('redraw does not accumulate energy and rewind clears and restores the spatial field', t => {
  const { draw, sample } = fixture(t);
  const read = () => [sample(-0.65), sample(0), sample(0.65)];
  draw(-1, 1);
  const full = read();
  assert.ok(full[2] > 0);
  draw(-1, 1);
  assert.deepEqual(read(), full);
  draw(-1, 1, 0);
  assert.deepEqual(read(), [0, 0, 0]);
  draw(-1, 1);
  assert.deepEqual(read(), full);
});

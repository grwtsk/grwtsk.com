import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { receivers } from '../src/colonization/light-field.js';

function targets(...xyz) {
  const position = { array: Float32Array.from(xyz.flat()), count: xyz.length };
  const radiance = { array: new Float32Array(position.array.length) };
  return { attributes: { position, radiance }, drawRange: { start: 0, count: xyz.length } };
}

function lamp(wave, [x, y, z] = [0, 0, 0], distance = 1, slot = -1) {
  return { position: { x, y, z }, distance, userData: { wave: Float64Array.from(wave), slot } };
}

test('equal waves quadruple the isolated power and opposite waves cancel exactly', () => {
  const receive = receivers(), points = targets([0, 0, 0]);
  const wave = [1, 0, 0, 1, 1, -1];
  const lamps = [lamp(wave), lamp(wave)];
  const { array } = points.attributes.radiance;
  receive(points, lamps, 1, false);
  assert.deepEqual([...array], [1, 1, 2]);
  receive(points, lamps, 2, false);
  assert.deepEqual([...array], [4, 4, 8]);
  lamps[1] = lamp(wave.map(x => -x));
  receive(points, lamps, 2, false);
  assert.deepEqual([...array], [0, 0, 0]);
});

test('red cancels while green reinforces and blue meets in quadrature', () => {
  const points = targets([0, 0, 0]);
  receivers()(points, [lamp([1, 0, 1, 0, 1, 0]), lamp([-1, 0, 1, 0, 0, 1])], 2, true);
  assert.deepEqual([...points.attributes.radiance.array], [0, 4, 2]);
});

test('unequal paths change the phase as well as the envelope', () => {
  const points = targets([0, 0, 0]);
  const here = lamp([1, 0, 1, 0, 0, 0]);
  const away = lamp([0, 1, 0, -1, 1, 0], [0, 0, 0.125], 0.25);
  receivers()(points, [here, away], 2, false);
  // The second source arrives at half power, advanced by one radian.
  const [r, g, b] = points.attributes.radiance.array;
  const cross = Math.SQRT2 * Math.sin(1);
  assert.ok(Math.abs(r - (1.5 - cross)) < 1e-6);
  assert.ok(Math.abs(g - (1.5 + cross)) < 1e-6);
  assert.equal(b, 0.5);
});

test('projected overlap does not connect sources separated in depth', () => {
  const camera = new PerspectiveCamera(), near = [0, 0, -2], far = [0, 0, -4];
  const screen = p => new Vector3(...p).project(camera).toArray().slice(0, 2);
  assert.deepEqual(screen(near), screen(far));
  const points = targets(near, far);
  const lamps = [lamp([1, 0, 0, 0, 0, 0], near, 1, 0), lamp([-1, 0, 0, 0, 0, 0], far, 1, 1)];
  const receive = receivers();
  receive(points, lamps, 2, false);
  assert.deepEqual([...points.attributes.radiance.array], [1, 0, 0, 1, 0, 0]);
  receive(points, lamps, 2, true);
  assert.deepEqual([...points.attributes.radiance.array], [0, 0, 0, 0, 0, 0]);
});

test('the grid matches direct polar summation across mixed radii, hidden slots and rewind', () => {
  const receive = receivers();
  let seed = 382;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const coords = () => [random() - 0.5, random() - 0.5, random() - 0.5];
  const points = targets(...Array.from({ length: 113 }, coords));
  const { position, radiance } = points.attributes;
  const lamps = Array.from({ length: 43 }, (_, slot) =>
    lamp([...coords(), ...coords()], coords(), random(), slot));
  for (const [start, visible, count, buds] of [
    [0, 113, 43, true], [11, 85, 20, false], [0, 4, 43, true], [0, 4, 0, true], [0, 0, 43, false],
  ]) {
    points.drawRange = { start, count: visible };
    radiance.needsUpdate = false;
    receive(points, lamps, count, buds);
    assert.equal(radiance.needsUpdate, true);
    for (let i = 0; i < position.count; i++) {
      const [x, y, z] = position.array.subarray(3 * i, 3 * i + 3);
      for (let channel = 0; channel < 3; channel++) {
        let real = 0, imag = 0;
        if (i >= start && i < start + visible) {
          for (const { position: p, distance, userData: { slot, wave } } of lamps.slice(0, count)) {
            if (buds && slot === i) continue;
            const t = Math.hypot(x - p.x, y - p.y, z - p.z) / distance;
            if (t >= 1) continue;
            const a = wave[2 * channel], b = wave[2 * channel + 1];
            const power = (1 - t ** 4) ** 2 / (1 + 97 / 32 * t ** 2);
            const magnitude = Math.hypot(a, b) * Math.sqrt(power);
            const angle = Math.atan2(b, a) + 2 * t;
            real += magnitude * Math.cos(angle);
            imag += magnitude * Math.sin(angle);
          }
        }
        const power = real ** 2 + imag ** 2;
        assert.equal(radiance.array[3 * i + channel], Math.fround(power));
      }
    }
  }
});

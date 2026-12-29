import assert from 'node:assert/strict';
import test from 'node:test';
import { OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import { lightVolume } from '../src/colonization/light-volume.js';

function lamp(x, y, depth, radius, wave) {
  return { position: new Vector3(x, y, -depth), distance: radius, userData: { slot: 0, wave } };
}
const white = [1, 0, 1, 0, 1, 0];
const near = (a, b, tolerance = 1e-12) => assert.ok(Math.abs(a - b) < tolerance, a + ' vs ' + b);

test('the volume detects 4x power, a null and quadrature in distinct channels', () => {
  const camera = new PerspectiveCamera(60, 1, 0.1, 10);
  const a = lamp(0, 0, 3, 1, white), b = lamp(0, 0, 3, 1, [1, 0, -1, 0, 0, 1]);
  const integrate = lightVolume();
  const power = integrate([a], 1, camera, 1, 1).power[0];
  const [r, g, blue] = integrate([a, b], 2, camera, 1, 1).power;
  near(r, 4 * power);
  near(g, 0);
  near(blue, 2 * power);
  b.userData.wave = white.map(v => -v);
  b.position.z -= 1e-8;
  const result = integrate([a, b], 2, camera, 1, 1);
  assert.ok(result.power.every(v => v >= 0 && v < power * 1e-5));
  assert.equal(result.data[3], 0);
});

test('overlap between centers contributes even if neither center lies in the other light', () => {
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  const a = lamp(-0.65, 0, 3, 1, white), b = lamp(0.65, 0, 3, 1, white);
  const integrate = lightVolume();
  const alone = integrate([a], 1, camera, 1, 1).power[0];
  assert.ok(alone > 0);
  near(integrate([a, b], 2, camera, 1, 1).power[0], 4 * alone, 1e-7);
  b.userData.wave = white.map(v => -v);
  near(integrate([a, b], 2, camera, 1, 1).power[0], 0, 1e-7);
  b.position.z -= 2;
  near(integrate([a, b], 2, camera, 1, 1).power[0], 2 * alone);
});

// A dense midpoint integration of the summed field, independent of the
// projected bounds, lookup tables, pair expansion and Gaussian quadrature.
function reference(lamps, camera, u, v) {
  const direction = new Vector3(u, v, -1).normalize();
  const steps = 16384, dz = (camera.far - camera.near) / steps;
  const point = new Vector3(), sums = new Float64Array(6), result = [0, 0, 0];
  for (let j = 0; j < steps; j++) {
    point.copy(direction).multiplyScalar((camera.near + (j + 0.5) * dz) / -direction.z);
    sums.fill(0);
    for (const { position, distance, userData } of lamps) {
      const t = point.distanceTo(position) / distance;
      if (t >= 1) continue;
      const e = (1 - t ** 4) / Math.sqrt(1 + 97 / 32 * t * t);
      for (let c = 0; c < 6; c += 2) {
        const a = userData.wave[c], b = userData.wave[c + 1];
        const amp = e * Math.hypot(a, b), phase = Math.atan2(b, a) + 2 * t;
        sums[c] += amp * Math.cos(phase);
        sums[c + 1] += amp * Math.sin(phase);
      }
    }
    for (let c = 0; c < 3; c++)
      result[c] += (sums[2 * c] ** 2 + sums[2 * c + 1] ** 2) * dz / (-direction.z * 4 * Math.PI);
  }
  return result;
}

test('mixed radii and phases agree with direct 3D integration through clipped and oblique chords', () => {
  const camera = new PerspectiveCamera(50, 1, 1.9, 3.2);
  const lamps = [
    lamp(0.12, 0.12, 2.25, 0.8, [0, 1, -1, 0, 0.5, -0.5]),
    lamp(0.18, 0.2, 2.5, 0.65, [1, 0, 0, 1, -0.5, 0.5]),
    lamp(0.35, 0.25, 2.85, 0.95, [0.3, -0.4, 0, -1, 0, 1]),
  ];
  const integrate = lightVolume();
  const { power } = integrate(lamps, lamps.length, camera, 9, 9);
  const original = power.slice();
  const step = 2 / (9 * camera.projectionMatrix.elements[5]);
  for (const [x, y] of [[0, 0], [1, 1], [1, 0], [-1, 1], [0, 2], [2, 1], [4, -4]]) {
    const expected = reference(lamps, camera, x * step, y * step);
    const k = 3 * ((4 - y) * 9 + 4 + x);
    expected.forEach((value, c) => near(power[k + c], value, 2e-5));
  }
  integrate(lamps.reverse(), lamps.length, camera, 9, 9, false);
  power.forEach((v, i) => near(v, original[i]));
  assert.ok(integrate([], 0, camera, 9, 9).power.every(v => v === 0));
});

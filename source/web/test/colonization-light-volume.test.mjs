import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { lightVolume } from '../src/colonization/light-volume.js';

const white = [1, 0, 1, 0, 1, 0];
const near = (a, b, tolerance = 1e-12) => assert.ok(Math.abs(a - b) <= tolerance, a + ' vs ' + b);

function lamp(z, radius, wave = white, slot = -1) {
  return { position: new Vector3(0, 0, z), distance: radius,
    userData: { slot, wave: Float64Array.from(wave) } };
}

// Exact single-source integral. J[n] integrates t^(2n)/(1 + b t²) from 0 to 1.
// The spherical volume element gives 4π R³ t² dt.
const b = 97 / 32, J = [Math.atan(Math.sqrt(b)) / Math.sqrt(b)];
for (let n = 1; n <= 5; n++) J.push((1 / (2 * n - 1) - J[n - 1]) / b);
const unitPower = 4 * Math.PI * (J[1] - 2 * J[3] + J[5]);

test('the integral has volume units, uses only the active prefix and resets its RGB buffer', () => {
  const integrate = lightVolume();
  const lamps = [lamp(50, 1, [3, 4, 0, 0, 0, -2], 0), lamp(50, 2)];
  const rgb = integrate(lamps, 1);
  assert.ok(rgb instanceof Float64Array && rgb.length === 3);
  for (const radius of [1, 0.125, 2]) {
    lamps[0].distance = radius;
    assert.equal(integrate(lamps, 1), rgb);
    [25, 0, 4].forEach((power, c) => near(rgb[c], power * unitPower * radius ** 3, 1e-9));
  }
  assert.equal(integrate(lamps, 0), rgb);
  assert.deepEqual([...rgb], [0, 0, 0]);
});

test('coincident sources reinforce, cancel and meet in quadrature in separate channels', () => {
  const integrate = lightVolume();
  const lamps = [lamp(0, 1), lamp(0, 1, [1, 0, -1, 0, 0, 1])];
  const [red, green, blue] = integrate(lamps, 2);
  near(red, 4 * unitPower, 1e-10);
  near(green, 0);
  near(blue, 2 * unitPower, 1e-10);
  lamps[1].userData.wave = white.map(v => -v);
  assert.ok(integrate(lamps, 2).every(v => v >= 0 && v < 1e-12));
  lamps[1].position.z = 1e-8;
  assert.ok(integrate(lamps, 2).every(v => v >= 0 && v < 1e-7));
});

test('disjoint and tangent spheres add power, partial overlap contributes away from both centers', () => {
  const integrate = lightVolume();
  const lamps = [lamp(0, 1), lamp(3, 0.75, [1, 0, -1, 0, 0, 1])];
  const separate = unitPower * (1 + 0.75 ** 3);
  for (const distance of [3, 1.75]) {
    lamps[1].position.z = distance;
    for (const power of integrate(lamps, 2)) near(power, separate, 1e-10);
  }
  lamps[1].position.z = 1.125;
  const [reinforced, reduced] = integrate(lamps, 2);
  assert.ok(reinforced > separate && reduced < separate);
  near(reinforced + reduced, 2 * separate, 1e-10);
});

// Independent cylindrical integration for lights on the z axis. Sum the
// complex waves first, then integrate their squared norm with 2πρ dρ dz.
// Split both Simpson grids at the support boundaries of every sphere.
function reference(lamps, steps = 80) {
  const planes = lamps.flatMap(({ position: { z }, distance: r }) => [z - r, z, z + r]).sort((a, b) => a - b);
  const weight = i => (i === 0 || i === steps) ? 1 : i % 2 ? 4 : 2;
  const sums = new Float64Array(6), result = [0, 0, 0];
  for (let p = 1; p < planes.length; p++) {
    const dz = (planes[p] - planes[p - 1]) / steps;
    if (!dz) continue;
    for (let i = 0; i <= steps; i++) {
      const z = planes[p - 1] + i * dz;
      const radii = [0];
      for (const { position, distance } of lamps) {
        const r2 = distance ** 2 - (z - position.z) ** 2;
        if (r2 > 0) radii.push(Math.sqrt(r2));
      }
      radii.sort((a, b) => a - b);
      for (let k = 1; k < radii.length; k++) {
        const dr = (radii[k] - radii[k - 1]) / steps;
        if (!dr) continue;
        for (let j = 0; j <= steps; j++) {
          const rho = radii[k - 1] + j * dr;
          sums.fill(0);
          for (const { position, distance, userData: { wave } } of lamps) {
            const t = Math.hypot(z - position.z, rho) / distance;
            if (t >= 1) continue;
            const a = (1 - t ** 4) / Math.sqrt(1 + 97 / 32 * t ** 2);
            const x = a * Math.cos(2 * t), y = a * Math.sin(2 * t);
            for (let c = 0; c < 6; c += 2) {
              sums[c] += x * wave[c] - y * wave[c + 1];
              sums[c + 1] += y * wave[c] + x * wave[c + 1];
            }
          }
          const volume = 2 * Math.PI * rho * dr * dz * weight(i) * weight(j) / 9;
          for (let c = 0; c < 3; c++)
            result[c] += volume * (sums[2 * c] ** 2 + sums[2 * c + 1] ** 2);
        }
      }
    }
  }
  return result;
}

test('mixed radii and phases match direct integration for concentric, nested and crossing spheres', () => {
  const integrate = lightVolume();
  const a = lamp(0, 1, [0, 1, -1, 0, 0.5, -0.5], 3);
  const inner = lamp(0.3125, 0.45, [1, 0, 0, -1, -0.5, 0.5]);
  const concentric = lamp(0, inner.distance, inner.userData.wave);
  const outer = lamp(1.125, 0.85, [0.3, -0.4, 0, -1, 0, 1]);
  for (const lamps of [[a, concentric], [a, inner], [a, outer], [a, inner, outer]]) {
    const expected = reference(lamps);
    const rgb = integrate(lamps, lamps.length);
    expected.forEach((value, c) => near(rgb[c], value, 1e-7));
  }
});

test('order, rigid motion and global phase leave ambient power unchanged', () => {
  const integrate = lightVolume();
  const lamps = [
    lamp(-0.5, 0.92, [0, 1, -1, 0.1, 0.5, -0.5]),
    lamp(0, 0.57, [1, 0, 0, 1, -0.5, 0.5]),
    lamp(0.23, 0.7, [0.3, -0.4, 0, -1, 0, 1]),
  ];
  const expected = integrate(lamps, lamps.length).slice();
  const check = () => integrate(lamps, lamps.length).forEach((v, c) => near(v, expected[c]));
  lamps.reverse();
  check();
  const axis = new Vector3(-1, 3, 2).normalize(), offset = new Vector3(7, -5, 4);
  for (const { position } of lamps) position.applyAxisAngle(axis, 1.23).add(offset);
  check();
  for (const { userData: { wave } } of lamps)
    for (let c = 0; c < 6; c += 2) [wave[c], wave[c + 1]] = [-wave[c + 1], wave[c]];
  check();
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { lightVolume } from '../src/colonization/light-volume.js';

test('filtering y and z preserves the exact x-sweep sum across mask boundaries', () => {
  const integrate = lightVolume();
  const lamps = Array.from({ length: 257 }, (_, i) => ({
    position: new Vector3(32 + i % 9, 32 + i * 13 % 64, 32 + i * 29 % 63).divideScalar(128),
    distance: (1 + i % 12) / 128,
    userData: { wave: Float64Array.from({ length: 6 }, (_, j) => Math.sin(i + j * i)) },
  }));
  const size = 3 * 32 ** 3, grid = new Float64Array(size);
  function power(count, scale, origin) {
    const lattice = { grid, size, nx: 32, ny: 32, nz: 32, ox: origin, oy: origin, oz: origin,
      pad: 6, scale, add: () => assert.fail('all deposits should fit in the lattice') };
    return integrate(lamps, count, { begin() {}, lattice }).slice();
  }
  for (const count of [128, 129, 255, 256, 257]) {
    // At scale 32 even the smallest y-r and z-r exceed the outer
    // bin edge. Every candidate passes both masks. Scale 8 resolves
    // those same spheres across many bins without moving a source.
    assert.deepEqual(power(count, 8, -8), power(count, 32, 0));
  }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { gpuPairs } from '../src/colonization/gpu-pairs.js';

const lattice = { nx: 21, ny: 22, nz: 19, ox: -9, oy: -10, oz: -8, scale: 2, pad: 3 };
const lamp = (x, y, z, distance) => ({ position: { x, y, z }, distance });

// Independent all-pairs reference, including the original (unsorted)
// lamp indices, containment and the common axial interval midpoint.
function check(enumerate, lamps, count) {
  const { nx, ny, nz, ox, oy, oz, scale, pad } = lattice;
  const cells = nx * ny * nz, origin = [ox, oy, oz], size = [nx, ny, nz];
  const result = enumerate(lamps, count, lattice);
  const { dense, outer, starts } = result;
  assert.equal(starts.length, cells + 1);
  assert.equal(starts[0], 0);
  assert.equal(starts[cells] * 8, dense.length);
  const remaining = new Set();
  const position = i => Object.values(lamps[i].position);
  const squared = (i, j) => position(i).reduce((s, v, k) => s + (v - position(j)[k]) ** 2, 0);
  for (let i = 0; i < count; i++) for (let j = i; j < count; j++) {
    if (squared(i, j) < (lamps[i].distance + lamps[j].distance) ** 2) remaining.add(i * count + j);
  }
  function verify(data, first, end, cell) {
    assert.ok(end >= first);
    for (let i = first; i < end; i++) {
      const term = data.subarray(8 * i, 8 * (i + 1));
      const [, , , d, a, b, s, t] = term;
      assert.ok(remaining.delete(Math.min(a, b) * count + Math.max(a, b)), 'missing or duplicate lamp pair');
      const small = lamps[a].distance, large = lamps[b].distance;
      assert.ok(small <= large);
      const distance = Math.sqrt(squared(a, b));
      assert.equal(d, Math.fround(distance));
      assert.equal(s, 0);
      assert.equal(t, 0);
      const f = distance <= large - small ? 0 : (distance - large + small) / (2 * distance);
      const p = position(a).map((v, k) => (v + f * (position(b)[k] - v)) * scale);
      const [x, y, z] = p.map((v, k) => Math.floor(v) - origin[k]);
      const outside = [x, y, z].some((v, k) => v < pad || v >= size[k] - pad - 1);
      assert.equal(cell, outside ? cells : x + nx * (y + ny * z));
      for (let k = 0; k < 3; k++) assert.equal(term[k], Math.fround(outside ? p[k] : p[k] - Math.floor(p[k])));
    }
  }
  for (let i = 0; i < cells; i++) verify(dense, starts[i], starts[i + 1], i);
  verify(outer, 0, outer.length / 8, cells);
  assert.equal(remaining.size, 0);
  return result;
}

test('GPU prepass retains every self term and overlap through growth, empty frames and rewind', () => {
  const pairs = gpuPairs();
  const lights = Array.from({ length: 140 }, (_, i) =>
    lamp(0.04 * Math.sin(3 * i), 0.01 * (i % 9), 0.02 * Math.cos(i), 0.2 + i % 4 / 40));
  lights.push(lamp(-200, 4, 7, 0.1), lamp(-200.15, 4, 7, 0.08), lamp(12, 5, -19, 0.1));
  const first = check(pairs, lights, lights.length);
  const saved = first.dense.slice();
  for (const n of [0, 1, 64, 65]) check(pairs, lights, n);
  assert.deepEqual(check(pairs, lights, lights.length).dense, saved);
});

test('GPU prepass classifies in f64 across tangencies, cell faces and distant escape', () => {
  const lights = [
    lamp(0, 0, 0, 0.25), lamp(0.5, 0, 0, 0.25), lamp(0.5 - 1e-11, 0, 0, 0.25),
    lamp(0, 0, 0, 0.75), lamp(4.5 - 1e-12, 0, 0, 0.3), lamp(4.5, 0, 0, 0.3),
    lamp(1e21, 0, -2000, 0.25), lamp(1e21, 0.2, -2000, 0.06), lamp(-1e19, -20, 30, 0.5),
  ];
  check(gpuPairs(), lights, lights.length);
});

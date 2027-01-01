import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { diffuseField } from '../src/colonization/diffuse-field.js';
import { lightVolume } from '../src/colonization/light-volume.js';
import { bridgeLighting } from '../src/colonization/bridge-light.js';

const makeField = () => diffuseField([{ radius: 0.1, power: 1, origin: [0, 0, 0] }]);
const near = (a, b, tolerance) => assert.ok(Math.abs(a - b) <= tolerance, a + ' vs ' + b);

test('Wasm overlap and heat passes track the direct quadrature through growth and escape', t => {
  const fast = lightVolume(), full = lightVolume();
  const field = makeField(), reference = makeField();
  const instances = t.mock.method(WebAssembly, 'Instance');
  const lamps = Array.from({ length: 500 }, (_, i) => ({
    position: new Vector3(0.24 * Math.cos(i * 2.43), 0.15 * Math.sin(i * 7.9), 0.05 * Math.sin(i)),
    distance: 0.003 + 0.13 * (i % 71) / 70,
    userData: { wave: Float64Array.from({ length: 6 }, (_, j) => Math.sin(i * j + 0.2)) },
  }));
  const sample = (f, p) => f.sampleRGB(p.x, p.y, p.z, []);
  for (const count of [128, 500, 256, 0, 128]) {
    lamps[0].position.x = count === 256 ? 300 : 0;
    const actual = fast(lamps, count, field);
    // Read the same exchange through the streaming API without a Wasm lattice.
    const { begin, add, diffuse } = reference;
    const expected = full(lamps, count, { begin, add, diffuse });
    for (let c = 0; c < 3; c++) near(actual[c], expected[c], 1e-6 * expected[c]);
    for (let i = 0; i < lamps.length; i += 11) {
      const a = sample(field, lamps[i].position), b = sample(reference, lamps[i].position);
      for (let c = 0; c < 3; c++) near(a[c], b[c], 1e-6 * b[c]);
    }
  }
  assert.ok(instances.mock.callCount());
});

test('sparse exterior light matches the dense four-step filter at the boundary and far away', () => {
  const sparse = makeField(), dense = makeField();
  const { scale } = dense.lattice;
  const lights = [16.8, 17.1, -17.9, -17.2, 20000.3].map(x => ({
    position: new Vector3(x / scale, -0.031, 0.017),
  }));
  function deposit(f, sources) {
    f.begin(sources, sources.length);
    for (const { position } of sources) f.add(position.x, position.y, position.z, 0.018, 0.013, 0.004);
    f.diffuse();
  }
  deposit(sparse, lights);
  assert.ok(sparse.lattice.size <= 3 * 48 ** 3);
  assert.ok(Number.isFinite(sparse.lattice.interior));
  for (const group of [lights.slice(0, 2), lights.slice(2, 4), lights.slice(4)]) {
    deposit(dense, group);
    assert.equal(dense.lattice.interior, Infinity);
    for (let k = -32; k < 32; k++) {
      const x = group[0].position.x + k / (4 * scale);
      near(sparse.sample(x, 0.03, -0.02), dense.sample(x, 0.03, -0.02), 1e-13);
    }
  }
  assert.equal(sparse.sample(100, 0, 0), 0);
});

test('the bridge shader reuses its texture and falls back when float filtering is absent', () => {
  const field = makeField();
  const gpu = bridgeLighting({ getExtension: () => true, getParameter: () => 256 });
  const fallback = bridgeLighting({ getExtension: () => null });
  assert.equal(fallback.update(field.lattice), false);
  assert.equal(gpu.update(field.lattice), true);
  const texture = gpu.uniforms.lightGrid.value;
  assert.ok(texture.image.data.some(x => x > 0));
  assert.equal(gpu.update(field.lattice), true);
  assert.equal(gpu.uniforms.lightGrid.value, texture);
  field.begin([], 0);
  assert.equal(gpu.update(field.lattice), false);
  assert.equal(gpu.uniforms.lattice.value.w, 0);
  gpu.dispose();
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { diffuseField } from '../src/colonization/diffuse-field.js';
import { ambientTint } from '../src/colonization/transfer.js';

test('Wasm branch and bridge profiles preserve signed exterior lighting and shared joints', () => {
  const field = diffuseField([{ radius: 0.1, power: 1, origin: [0, 0, 0] }]);
  const { scale } = field.lattice;
  const lights = [0, 16, 17, 17.1, 17.2, 81, -18, 20000].map(x => ({
    position: { x: x / scale, y: 0, z: 0 },
  }));
  field.begin(lights, lights.length);
  for (const { position } of lights) field.add(position.x, 0, 0, 0.2, position.x === 17 / scale ? -0.1 : 0.1, 0.4);
  field.diffuse();
  const shade = field.profiles();
  assert.ok(shade);
  function reference(p) {
    const out = new Float32Array(4);
    field.sampleRGB(...p, out, 1);
    const y = ambientTint(out, 1);
    out[0] = Math.sqrt((0.18 + y) / (1 + y));
    return out;
  }
  const xyz = Float32Array.from([-18, 0, 0, 17, 0, 0, 17, 0, 0, 81, 0, 0], v => v / scale);
  const branches = new Float32Array(16);
  const trace = { roots: 1, nodes: [{}, { parent: 0 }, { parent: 1 }] };
  shade(xyz, trace, branches, 2, 1, 0, true);
  for (let i = 0; i < 4; i++) {
    assert.deepEqual(branches.slice(4 * i, 4 * i + 4), reference(xyz.slice(3 * i, 3 * i + 3)));
  }
  const curves = new Float32Array(136);
  shade(xyz, xyz, curves, 2, 16, field.lattice.interior, true);
  for (let i = 0; i < 2; i++) for (let j = 0; j <= 16; j++) {
    const t = j / 16, u = 1 - t, a = xyz[6 * i], b = xyz[6 * i + 3];
    const x = u * u * u * a + 3 * u * u * t * a + 3 * u * t * t * b + t * t * t * b;
    const offset = 68 * i + 4 * j;
    assert.deepEqual(curves.slice(offset, offset + 4), reference([x, 0, 0]));
  }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { connectionLight } from '../src/colonization/connection-light.js';
import { propagated, reflected, wireReceivers } from '../src/colonization/wire-shading.js';

test('worker packets detect power after interference and keep the original pigment', () => {
  const nodes = [
    { position: [0, 0, 0] },
    { position: [1, 0, 0], parent: 0 },
    { position: [1, 1, 0], parent: 1 },
    { position: [1, -1, 0], parent: 1 },
  ];
  const votes = [[], [], ...[0, Math.PI].map(phase => [{
    field: { bandwidth: 1, source: [Math.cos(phase), Math.sin(phase)], knots: [0, 1, phase, 1, 1, phase] },
  }])];
  const rgba = new Float32Array(24).fill(0.5);
  const light = connectionLight({ nodes, roots: 1, votes }, [0, 2, 3], rgba);
  const hue = () => ({ r: 1, g: 0.25, b: 0 });
  const fronts = Float64Array.of(1, 1, 1, 0, 1, 2, 1, 1, 0, 1);
  light.restore(fronts, hue, true, true);
  for (let j = 0; j < 8; j += 4) {
    assert.ok(rgba[j] < 1e-28 && rgba[j + 1] < 1e-28, 'opposite phases cancel along the common limb');
    assert.equal(rgba[j + 3], propagated);
  }
  for (let j = 8; j < 24; j += 4)
    assert.deepEqual([...rgba.slice(j, j + 4)], [1, 0.25, 0, propagated]);
  assert.ok(light.rest.every(value => value === 0.5));
  light.restore(fronts, hue, false, false);
  assert.ok(rgba.every(value => value >= 0 && value <= 1), 'synchronous renderer receives RGBA');
  light.restore([], hue, false, true);
  assert.deepEqual(rgba, light.rest);
});

test('indirect light gathers only unlit endpoints and restores their original order', () => {
  const xyz = Float32Array.from({ length: 30 }, (_, i) => i);
  const rgba = new Float32Array(40).fill(propagated);
  const edges = {
    drawRange: { count: 8 },
    attributes: { position: { array: xyz }, color: { array: rgba } },
  };
  const gather = wireReceivers(5);
  gather(edges, new Set([0, 2]), ({ drawRange, attributes }) => {
    const { position, radiance } = attributes;
    assert.equal(drawRange.count, 4);
    assert.ok(position.count >= drawRange.count);
    assert.deepEqual([...position.array.slice(0, 12)], [6, 7, 8, 9, 10, 11, 18, 19, 20, 21, 22, 23]);
    radiance.array.set(position.array);
  });
  for (let i = 0; i < 10; i++) {
    const expected = [2, 3, 6, 7].includes(i)
      ? [3 * i, 3 * i + 1, 3 * i + 2, reflected] : Array(4).fill(propagated);
    assert.deepEqual([...rgba.slice(4 * i, 4 * i + 4)], expected);
  }
  gather(edges, new Set([0, 1, 2, 3]), () => assert.fail('all visible limbs already have incident waves'));
});

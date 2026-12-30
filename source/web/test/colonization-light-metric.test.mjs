import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferAttribute, BufferGeometry, Color, PerspectiveCamera } from 'three';
import { amplitude } from '../src/colonization/light-field.js';
import { pointLights } from '../src/colonization/point-lights.js';
import { sourceAt, volumeColor, whitePoint } from '../src/colonization/transfer.js';

const near = (actual, expected, tolerance = 1e-10) =>
  assert.ok(Math.abs(actual - expected) < tolerance, actual + ' vs ' + expected);
const radius = 1 / 16;
const bud = sign => ({ color: new Color(1, 1, 1), power: 1, radius, phase: [0, sign] });

function fixture(t, positions, emitters) {
  const lights = pointLights(), points = new BufferGeometry(), n = positions.length;
  const camera = new PerspectiveCamera(90, 1);
  camera.position.z = 2;
  camera.updateMatrixWorld();
  points.setAttribute('position', new BufferAttribute(Float32Array.from(positions.flat()), 3));
  for (const name of ['emission', 'radiance', 'color', 'ambient'])
    points.setAttribute(name, new BufferAttribute(new Float32Array(3 * n), 3));
  points.setAttribute('diameter', new BufferAttribute(new Float32Array(n).fill(1.5), 1));
  points.setDrawRange(0, n);
  const drawing = { points, light: { emitters, restingVolume: emitters.length * (2 * radius) ** 3 },
    contacts: new Set() };
  const draw = metric => lights.update(drawing, true, 512, 512, camera, metric);
  const sources = () => lights.group.children.filter(o => o.isPointLight && o.visible);
  t.after(() => { lights.dispose(); points.dispose(); });
  return { draw, sources, drawing, ambient: lights.ambient, attributes: points.attributes };
}

test('surface brightness is shifted once for emission, direct and diffuse light with a fixed white reference', t => {
  const tip = bud(-1);
  tip.color.setRGB(1, 0.25, 0);
  const { draw, sources, drawing, ambient, attributes } = fixture(t, [[0, 0, 0], [0, 0, radius]], [tip]);
  drawing.contacts.add(0);
  draw();
  const [lamp] = sources(), total = ambient.intensity;
  const sample = () => ambient.userData.sample(0, 0, 2 * radius);
  const rest = sample();
  assert.ok(total > 0 && rest > 0);
  for (const g of [0.99, 1.01, 1]) {
    const probes = [];
    draw({ lapse(...xyz) { probes.push(xyz); return g; } });
    assert.deepEqual(probes, [[0, 0, 0]]);
    near(lamp.intensity, radius ** 2 * g ** 4);
    near(lamp.userData.wave[1], -(g ** 2));
    near(attributes.emission.getX(0), g ** 4, 1e-6);
    near(attributes.radiance.getX(1), g ** 4 / 2, 1e-6);
    near(attributes.radiance.getY(1), g ** 4 / 8, 1e-6);
    assert.equal(attributes.radiance.getZ(1), 0);
    near(ambient.intensity / total, g ** 4);
    near(sample() / rest, g ** 4);
    const white = whitePoint(attributes, [{ i: 0 }]);
    const rgb = volumeColor(sourceAt(attributes, 0, []), 1.5, 0, white, new Color());
    for (const c of rgb.toArray()) near(c, 1);
  }
  assert.equal(tip.power, 1);
});

test('two opposed buds at different depths in the same projection interfere according to their own local lapse', t => {
  const { draw, attributes, sources } = fixture(t, [[0, 0, -radius], [0, 0, radius], [0, 0, 0]],
    [bud(1), bud(-1)]);
  draw();
  near(attributes.radiance.getX(2), 0);
  const a = 0.99, b = 1.01;
  draw({ lapse: (x, y, z) => z < 0 ? a : b });
  const [front, back] = sources();
  near(front.userData.wave[1], a ** 2);
  near(back.userData.wave[1], -(b ** 2));
  near(attributes.radiance.getX(2), amplitude(0.25) ** 2 * (a ** 2 - b ** 2) ** 2);
  draw({ lapse: () => a });
  near(attributes.radiance.getX(2), 0);
});

test('a bridge peak samples the physical cubic while its color follows the deflected projection', t => {
  const { draw, drawing, sources } = fixture(t, [[0, 0, 0]], []);
  drawing.projection = { triggerRadius: 32 };
  drawing.links = { quads: { instanceCount: 1 },
    positions: [0, 0, 0, 1, 0, 0], handles: [1 / 3, 0, 0, 2 / 3, 0, 0],
    emission: [Float32Array.of(0.5, 0, 0, 1, 1, radius)],
    phases: [Float64Array.of(0, 0, 0, 0, -1, 0)] };
  const metric = { lapse: x => 1 - x / 50 };
  draw(metric);
  const [lamp] = sources();
  near(lamp.intensity, radius ** 2 * 0.99 ** 4);
  near(lamp.color.r, lamp.color.b);
  drawing.projection.lens = { offset(x, y, z, shift) { shift[0] = -x; } };
  draw(metric);
  near(lamp.color.r, 0);
  near(lamp.color.b, 1);
  near(lamp.intensity, radius ** 2 * 0.99 ** 4);
  near(lamp.userData.wave[4], -(0.99 ** 2));
  drawing.links.handles[0] += 2 / 3;
  draw(metric);
  near(lamp.position.x, 0.75);
  near(lamp.intensity, radius ** 2 * 0.985 ** 4);
});

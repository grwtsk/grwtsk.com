import assert from 'node:assert/strict';
import test from 'node:test';
import { AmbientLight, BufferAttribute, BufferGeometry, Color, PerspectiveCamera, PointLight } from 'three';
import { pointLights } from '../src/colonization/point-lights.js';

const width = 384, height = 256;

function fixture(t, xyz) {
  const lamps = pointLights(), points = new BufferGeometry();
  points.setAttribute('position', new BufferAttribute(new Float32Array(xyz.flat()), 3));
  const rgb = new Float32Array(xyz.length * 3);
  points.setAttribute('radiance', new BufferAttribute(rgb, 3));
  points.setDrawRange(1, xyz.length - 1);
  const emitters = [];
  const camera = new PerspectiveCamera(90, width / height);
  camera.position.z = 2;
  const drawing = { light: { emitters }, points, contacts: new Set(), projection: { triggerRadius: 16.64 } };
  const draw = (dark = true) => {
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    lamps.update(drawing, dark, width, height, camera);
  };
  const active = () => lamps.group.children.filter(o => o instanceof PointLight && o.visible);
  const ambient = lamps.group.children.find(o => o instanceof AmbientLight);
  t.after(() => { points.dispose(); lamps.dispose(); });
  return { lamps, drawing, emitters, camera, rgb, draw, active, ambient };
}

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, actual + ' vs ' + expected);
const neutral = ({ r, g, b }) => r === g && g === b;

function checkAmbient(ambient) {
  assert.ok(ambient instanceof AmbientLight && ambient.visible);
  assert.ok(Number.isFinite(ambient.intensity) && ambient.intensity > 0);
  assert.deepEqual(ambient.color.toArray(), [1, 1, 1]);
}

test('Three point lights fall off in three dimensions and never color hidden or self receivers', t => {
  // The root and the unborn tip are in range. The samples along Z all
  // project to the same pixel despite their different physical distances.
  const { lamps, drawing, emitters, rgb, draw, active, ambient } = fixture(t, [
    [0, 0, 0], [0, 0, -0.01], [0, 0, 0.01], [0, 0, 0.03],
    [0, 0, 0.09], [0, 0, 0.13], [0, 0, -0.01], [0, 0, 0],
  ]);
  drawing.points.setDrawRange(1, 6);
  const tip = { color: new Color(1, 0.2, 0), power: 1, radius: 0.02, phase: [1, 0] };
  drawing.contacts.add(1);
  emitters[0] = emitters[1] = emitters[7] = tip;
  draw();
  const [lamp] = active();
  assert.equal(lamp.decay, 2);
  near(lamp.distance, 2 * tip.radius);
  near(lamp.intensity, tip.radius ** 2);
  assert.equal(lamp.parent, lamps.group);
  assert.equal(active().length, 1);
  checkAmbient(ambient);
  assert.ok(lamp.position.z < 0);
  for (const i of [0, 1, 4, 5, 7]) {
    for (const c of [0, 1, 2]) near(rgb[3 * i + c], 0);
  }
  near(rgb[6], 0.5);
  near(rgb[7], 0.1);
  near(rgb[8], 0);
  near(rgb[9], 0);
  near(rgb[18], 1);
  const weak = rgb[6], initialAmbient = ambient.intensity;
  tip.power = 2;
  draw();
  near(rgb[6], 2 * weak);
  near(ambient.intensity / initialAmbient, 2);
  const intensity = lamp.intensity;
  tip.radius *= 2;
  draw();
  near(lamp.intensity, intensity * 4);
  near(rgb[9], 1);
  near(rgb[18], 2);
  drawing.points.attributes.position.setZ(1, 0.2);
  draw();
  assert.equal(active()[0], lamp);
  near(lamp.position.z, 0.2);
  near(rgb[6], 0);
  emitters[1] = undefined;
  draw();
  assert.ok(rgb.every(v => v === 0));
  assert.equal(lamp.intensity, 0);
  assert.equal(lamp.visible, false);
  assert.equal(ambient.visible, false);
  assert.equal(ambient.intensity, 0);
  emitters[1] = { ...tip, power: 0 };
  draw();
  assert.equal(active().length, 0);
  emitters[1] = { ...tip, power: 0.5 };
  draw();
  assert.equal(active()[0], lamp);
});

test('wire receivers at a bud receive full radiance, even at a matching buffer index', t => {
  const { drawing, rgb, emitters, draw, ambient } = fixture(t, [[0, 0, 0], [0, 0, 0]]);
  emitters[1] = { power: 2, radius: 0.125, color: new Color(0, 1, 0), phase: [0, 1] };
  drawing.contacts.add(1);
  const position = { array: Float32Array.of(0, 0, 0, 0, 0, 0, 0.125, 0, 0), count: 3 };
  const radiance = { array: new Float32Array(9) };
  const intensities = [];
  drawing.illuminate = (receive, light) => {
    assert.equal(light, ambient);
    intensities.push(light.intensity);
    receive({ attributes: { position, radiance }, drawRange: { start: 1, count: 2 } });
  };
  draw();
  checkAmbient(ambient);
  const full = ambient.intensity;
  assert.ok(rgb.every(v => v === 0));
  assert.deepEqual([...radiance.array], [0, 0, 0, 0, 2, 0, 0, 1, 0]);
  emitters.length = 0;
  draw();
  assert.ok(radiance.array.every(v => v === 0));
  assert.deepEqual(intensities, [full, 0]);
});

test('interference peaks follow the moving cubic, fade and disappear when rewound', t => {
  const { drawing, draw, active } = fixture(t, [[0, 0, 0]]);
  const peaks = new Float32Array([0.137, 1, 0, 0, 0.25, 0.02, 0.62, 0, 1, 0, 1, 0.05]);
  // The controls produce x=t, y=3t(1-t), z=t³.
  const links = drawing.links = { quads: { instanceCount: 1 },
    positions: [0, 0, 0, 1, 0, 1], handles: [1 / 3, 1, 0, 2 / 3, 1, 0],
    emission: [peaks], phases: [Float64Array.of(1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0)] };
  draw();
  const sources = active();
  assert.equal(sources.length, 2);
  for (const [i, lamp] of sources.entries()) {
    const t = peaks[6 * i], radius = peaks[6 * i + 5];
    near(lamp.position.x, t);
    near(lamp.position.y, 3 * t * (1 - t));
    near(lamp.position.z, t ** 3);
    assert.ok(neutral(lamp.color));
    near(lamp.intensity / radius ** 2, peaks[6 * i + 4]);
    near(lamp.distance, 2 * radius);
  }
  const full = sources[1].intensity;
  links.handles[1] = 2;
  peaks[4] = 0;
  peaks[10] = 0.375;
  draw();
  assert.equal(active().length, 1);
  assert.equal(active()[0], sources[0]);
  near(active()[0].position.y, 3 * peaks[6] * (1 - peaks[6]) * (2 - peaks[6]));
  near(active()[0].intensity / full, 0.375);
  assert.equal(sources[1].intensity, 0);
  links.quads.instanceCount = 0;
  draw();
  assert.equal(active().length, 0);
});

test('bridges can independently have no peaks, one peak, or many nonuniform peaks', t => {
  const { drawing, draw, active, ambient, rgb } = fixture(t, [[0, 0, 0], [2.11, 0, 0]]);
  const ts = [0.11, 0.26, 0.4, 0.46, 0.53, 0.71, 0.95];
  const many = new Float32Array(ts.flatMap((x, i) => [x, 0, 0, 1, i + 1, 0.01]));
  const emission = [new Float32Array([0.9, 1, 0, 0, 1, 0.01]), undefined, many];
  drawing.links = { quads: { instanceCount: 3 }, emission,
    phases: [Float64Array.of(1, 0, 0, 0, 0, 0), undefined,
      Float64Array.from(ts.flatMap(() => [0, 0, 0, 0, 1, 0]))],
    positions: [0, 1, 2].flatMap(i => [i, 0, 0, i + 1, 0, 0]),
    handles: [0, 1, 2].flatMap(i => [i + 1 / 3, 0, 0, i + 2 / 3, 0, 0]) };
  draw();
  const [first, ...others] = active();
  checkAmbient(ambient);
  near(first.position.x, 0.9);
  assert.equal(others.length, ts.length);
  for (const [i, lamp] of others.entries()) {
    near(lamp.position.x, 2 + ts[i]);
    near(lamp.intensity / first.intensity, i + 1);
    assert.ok(neutral(lamp.color));
  }
  assert.ok(rgb[3] > 0 && rgb[3] === rgb[4] && rgb[3] === rgb[5]);
  emission[2] = new Float32Array();
  draw();
  assert.equal(active().length, 1);
  assert.ok(rgb.every(v => v === 0));
  emission[0] = undefined;
  draw();
  assert.equal(active().length, 0);
  assert.equal(ambient.visible, false);
  assert.equal(ambient.intensity, 0);
});

test('1,890 pooled point lights share one ambient light without a halo plane or Canvas overlay', t => {
  const positions = Array.from({ length: 1891 }, (_, j) =>
    [j % 13, Math.floor(j / 13) % 13, Math.floor(j / 169)].map(x => x / 13));
  const { emitters, active, ambient, drawing, draw, lamps } = fixture(t, positions);
  for (let i = 1; i < positions.length; i++) {
    emitters[i] = { color: new Color(0, 1, 0), power: 1, radius: 0.015, phase: [1, 0] };
    if (i === 1) draw();
  }
  draw();
  assert.equal(active().length, positions.length - 1);
  checkAmbient(ambient);
  assert.equal(lamps.group.children.filter(o => o instanceof AmbientLight).length, 1);
  assert.ok(lamps.group.children.every(o => o.isLight));
  assert.equal(lamps.paint, undefined);
  const pool = active();
  assert.ok(pool.every(lamp => lamp.intensity > 0 && neutral(lamp.color)));
  drawing.points.setDrawRange(1, 0);
  draw();
  assert.equal(active().length, 0);
  assert.equal(ambient.visible, false);
  assert.equal(ambient.intensity, 0);
  drawing.points.setDrawRange(1, positions.length - 1);
  draw();
  assert.equal(active().length, pool.length);
  for (const [i, lamp] of active().entries()) assert.equal(lamp, pool[i]);
  checkAmbient(ambient);
  lamps.dispose();
  assert.equal(ambient.parent, null);
  assert.ok(pool.every(lamp => lamp.parent === null));
  assert.equal(lamps.group.children.length, 0);
});

test('buds illuminate outside the circle and regain neutral light immediately on exit', t => {
  const { drawing, emitters, ambient, draw, active, rgb } = fixture(t, [
    [0, 0, 0], [-0.75, 0.5, 0], [0, 0, 0], [-0.75, 0.5, 0], [0, 0, 0],
  ]);
  for (const i of [1, 2])
    emitters[i] = { power: 1, radius: 0.125, color: new Color(1, 0, 0), phase: [1, 0] };
  drawing.contacts.add(2);
  draw();
  const [outer, center] = active();
  assert.ok(neutral(outer.color));
  assert.ok(center.color.r > center.color.g);
  assert.ok(rgb[9] > 0 && rgb[9] === rgb[10] && rgb[9] === rgb[11]);
  assert.ok(rgb[12] > rgb[13]);
  checkAmbient(ambient);
  drawing.contacts.clear();
  draw();
  assert.ok(neutral(center.color) && center.intensity > 0);
  assert.ok(rgb[12] > 0 && rgb[12] === rgb[13] && rgb[12] === rgb[14]);
  checkAmbient(ambient);
  assert.deepEqual(emitters[2].color.toArray(), [1, 0, 0]);
});

test('a moving bridge peak takes its hue only while projected into the circle', t => {
  const { drawing, camera, ambient, draw, active } = fixture(t, [[0, 0, 0]]);
  drawing.links = { quads: { instanceCount: 1 },
    positions: [-0.75, 0, 0, 0.75, 0, 0], handles: [-0.25, 0, 0, 0.25, 0, 0],
    emission: [Float32Array.of(0.5, 0, 0, 1, 1, 0.0625)],
    phases: [Float64Array.of(0, 0, 0, 0, 0, 1)] };
  draw();
  const [lamp] = active();
  near(lamp.position.x, 0);
  assert.ok(lamp.color.b > lamp.color.r);
  checkAmbient(ambient);
  // Center 19.2px from the middle. Its 4px half-power radius still
  // intersects the circle of radius 16.64px.
  camera.position.x = 0.3;
  draw();
  assert.ok(lamp.color.b > lamp.color.r);
  // A shift of 16px on both axes puts the whole disc beyond the circle.
  camera.position.set(0.25, 0.25, 2);
  draw();
  assert.equal(active()[0], lamp);
  assert.ok(lamp.intensity > 0 && neutral(lamp.color));
  checkAmbient(ambient);
});

test('ambient intensity integrates coherent overlap and adds disjoint light in 3D', t => {
  const { drawing, emitters, ambient, draw, active } = fixture(t, [[0, 0, 0], [0, 0, 0], [0, 0, 0]]);
  emitters[1] = { power: 1, radius: 0.125, color: new Color(1, 0, 0), phase: [1, 0] };
  drawing.contacts = new Set([1, 2]);
  draw();
  checkAmbient(ambient);
  const single = ambient.intensity;
  emitters[2] = { ...emitters[1] };
  draw();
  near(ambient.intensity / single, 4);
  emitters[2].phase = [-1, 0];
  draw();
  assert.equal(active().length, 2);
  near(ambient.intensity / single, 0);
  assert.equal(ambient.visible, false);
  drawing.points.attributes.position.setZ(2, -0.125);
  draw();
  checkAmbient(ambient);
  assert.ok(ambient.intensity < 2 * single);
  // These sources still project to the same pixel but their support
  // no longer overlaps, so their opposite phases cannot cancel.
  drawing.points.attributes.position.setZ(2, -0.75);
  draw();
  checkAmbient(ambient);
  near(ambient.intensity / single, 2);
});

test('ambient illumination stays constant through zoom, orbit, clipping and theme changes', t => {
  const { emitters, ambient, camera, draw } = fixture(t, [[0, 0, 0], [0, 0, 0], [0.125, 0, 0]]);
  emitters[1] = { power: 1, radius: 0.125, color: new Color(0, 0, 1), phase: [1, 0] };
  emitters[2] = { power: 2, radius: 0.25, color: new Color(1, 0, 0), phase: [0, 1] };
  draw();
  checkAmbient(ambient);
  const reference = ambient.intensity;
  for (const [zoom, z, angle] of [[2, 4, 0], [1, 2, 0.7], [2, -2, 0]]) {
    camera.zoom = zoom;
    camera.position.z = z;
    camera.rotation.y = angle;
    draw(false);
    checkAmbient(ambient);
    near(ambient.intensity / reference, 1);
  }
});

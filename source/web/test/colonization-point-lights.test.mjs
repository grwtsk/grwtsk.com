import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferAttribute, BufferGeometry, Color, PointLight } from 'three';
import { lightCore } from '../src/colonization/light-scale.js';
import { pointLights } from '../src/colonization/point-lights.js';

function fixture(t, xyz) {
  const lamps = pointLights(), points = new BufferGeometry();
  points.setAttribute('position', new BufferAttribute(new Float32Array(xyz.flat()), 3));
  const rgb = new Float32Array(xyz.length * 3);
  points.setAttribute('radiance', new BufferAttribute(rgb, 3));
  points.setDrawRange(1, xyz.length - 1);
  const lights = new Map();
  const drawing = { light: { lights }, points };
  const draw = (dark = true) => lamps.update(drawing, dark, 800, 520);
  const active = () => lamps.group.children.filter(o => o instanceof PointLight && o.visible);
  const halos = lamps.group.children.find(o => o.isMesh);
  t.after(() => { points.dispose(); lamps.dispose(); });
  return { lamps, drawing, lights, rgb, draw, active, halos };
}

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, actual + ' vs ' + expected);

test('Three point lights fall off in three dimensions and never color hidden or self receivers', t => {
  // The root and the unborn tip are in range. The samples along Z all
  // project to the same pixel and cross a cell boundary at the origin.
  const { lamps, drawing, lights, rgb, draw, active, halos } = fixture(t, [
    [0, 0, 0], [0, 0, -0.01], [0, 0, 0.01], [0, 0, 0.03],
    [0, 0, 0.09], [0, 0, 0.13], [0, 0, -0.01], [0, 0, 0],
  ]);
  drawing.points.setDrawRange(1, 6);
  const tip = { slot: 1, color: new Color(1, 0.2, 0), power: 1 };
  lights.set(20, tip);
  draw();
  const [lamp] = active();
  assert.equal(lamp.decay, 2);
  assert.equal(lamp.parent, lamps.group);
  assert.ok(halos.geometry.isInstancedBufferGeometry);
  assert.equal(halos.geometry.instanceCount, 1);
  assert.equal(halos.material.uniforms.viewportCss.value.x, 800);
  assert.ok(lamp.position.z < 0);
  for (const i of [0, 1, 4, 5, 7]) {
    for (const c of [0, 1, 2]) near(rgb[3 * i + c], 0);
  }
  for (const [i, d] of [[2, 0.02], [3, 0.04]]) {
    const irradiance = lamp.intensity * (1 - (d / lamp.distance) ** 4) ** 2 / d ** lamp.decay;
    near(rgb[3 * i], irradiance);
    near(rgb[3 * i + 1], irradiance * 0.2);
    near(rgb[3 * i + 2], 0);
  }
  near(rgb[18], lamp.intensity / lightCore ** 2);
  const weak = rgb[6];
  tip.power = 2;
  draw();
  near(rgb[6], 2 * weak);
  drawing.points.attributes.position.setZ(1, 0.2);
  draw();
  assert.equal(active()[0], lamp);
  near(lamp.position.z, 0.2);
  near(rgb[6], 0);
  lights.clear();
  draw();
  assert.ok(rgb.every(v => v === 0));
  assert.equal(lamp.intensity, 0);
  assert.equal(lamp.visible, false);
  assert.equal(halos.visible, false);
  lights.set(21, { ...tip, power: 0 });
  draw();
  assert.equal(active().length, 0);
  lights.set(22, { ...tip, power: 0.5 });
  draw();
  assert.equal(active()[0], lamp);
});

test('interference peaks follow the moving cubic, fade and disappear when rewound', t => {
  const { drawing, draw, active, halos } = fixture(t, [[0, 0, 0]]);
  const peaks = new Float32Array([0.137, 1, 0, 0, 0.25, 0.62, 0, 1, 0, 1]);
  // The controls produce x=t, y=3t(1-t), z=t³.
  const links = drawing.links = { quads: { instanceCount: 1 },
    positions: [0, 0, 0, 1, 0, 1], handles: [1 / 3, 1, 0, 2 / 3, 1, 0],
    emission: [peaks] };
  draw();
  const sources = active();
  assert.equal(sources.length, 2);
  for (const [i, lamp] of sources.entries()) {
    const t = peaks[5 * i];
    near(lamp.position.x, t);
    near(lamp.position.y, 3 * t * (1 - t));
    near(lamp.position.z, t ** 3);
    near(lamp.color.toArray()[i], 1);
    near(lamp.intensity / sources[1].intensity, peaks[5 * i + 4]);
    near(halos.geometry.attributes.centerRadius.getX(i), t);
  }
  const full = sources[1].intensity;
  links.handles[1] = 2;
  peaks[4] = 0;
  peaks[9] = 0.375;
  draw();
  assert.equal(active().length, 1);
  assert.equal(active()[0], sources[0]);
  near(active()[0].position.y, 3 * peaks[5] * (1 - peaks[5]) * (2 - peaks[5]));
  near(active()[0].intensity / full, 0.375);
  assert.equal(halos.geometry.instanceCount, 1);
  assert.equal(sources[1].intensity, 0);
  links.quads.instanceCount = 0;
  draw();
  assert.equal(active().length, 0);
});

test('bridges can independently have no peaks, one peak, or many nonuniform peaks', t => {
  const { drawing, draw, active, halos, rgb } = fixture(t, [[0, 0, 0], [2.11, 0, 0]]);
  const ts = [0.11, 0.26, 0.4, 0.46, 0.53, 0.71, 0.95];
  const many = new Float32Array(ts.flatMap((x, i) => [x, 0, 0, 1, i + 1]));
  const emission = [new Float32Array([0.9, 1, 0, 0, 1]), undefined, many];
  drawing.links = { quads: { instanceCount: 3 }, emission,
    positions: [0, 1, 2].flatMap(i => [i, 0, 0, i + 1, 0, 0]),
    handles: [0, 1, 2].flatMap(i => [i + 1 / 3, 0, 0, i + 2 / 3, 0, 0]) };
  draw();
  const [first, ...others] = active();
  near(first.position.x, 0.9);
  assert.equal(others.length, ts.length);
  for (const [i, lamp] of others.entries()) {
    near(lamp.position.x, 2 + ts[i]);
    near(lamp.intensity / first.intensity, i + 1);
    near(lamp.color.b, 1);
  }
  assert.equal(halos.geometry.instanceCount, ts.length + 1);
  near(rgb[5], first.intensity / lightCore ** 2);
  emission[2] = new Float32Array();
  draw();
  assert.equal(active().length, 1);
  assert.ok(rgb.every(v => v === 0));
  emission[0] = undefined;
  draw();
  assert.equal(active().length, 0);
  assert.equal(halos.visible, false);
});

test('the glow pass grows without a light quota and releases its GPU resources', t => {
  const positions = Array.from({ length: 194 }, (_, j) => [j * 0.15, 0, 0]);
  const { lights, active, halos, draw, lamps } = fixture(t, positions);
  for (let i = 1; i < positions.length; i++) {
    lights.set(i, { slot: i, color: new Color(0, 1, 0), power: 1 });
    if (i === 1) draw();
  }
  draw();
  assert.equal(active().length, positions.length - 1);
  assert.equal(halos.geometry.instanceCount, positions.length - 1);
  assert.equal(halos.material.uniforms.viewportCss.value.y, 520);
  let disposed = 0;
  halos.geometry.addEventListener('dispose', () => disposed++);
  halos.material.addEventListener('dispose', () => disposed++);
  lamps.dispose();
  assert.equal(disposed, 2);
  assert.equal(lamps.group.children.length, 0);
});

test('Canvas uses the same projected emitter with a soft halo and no extra hit geometry', t => {
  const { lamps, lights, draw } = fixture(t, [[0, 0, 0], [0, 0, 0]]);
  lights.set(1, { slot: 1, power: 1, color: new Color(0, 0, 1) });
  const project = v => v.set(40, 30, 0, 1);
  const rgba = [];
  let rect;
  const ctx = { save() {}, restore() {}, fillRect(...args) { rect = args; },
    createRadialGradient(x, y, r, cx, cy, radius) {
      assert.deepEqual([x, y, r, cx, cy], [40, 30, 0, 40, 30]);
      assert.ok(radius >= 14 && radius <= 25);
      return { addColorStop(at, color) { rgba.push([at, color]); } };
    },
  };
  draw(false);
  lamps.paint(ctx, project, 800, 520, false);
  assert.equal(ctx.globalCompositeOperation, 'source-over');
  const alpha = rgba.map(([, color]) => parseInt(color.slice(-2), 16));
  assert.ok(alpha[0] > 0 && alpha.at(-1) === 0);
  assert.ok(alpha.slice(1).every((v, i) => v <= alpha[i]));
  assert.deepEqual(rect, [21, 11, 38, 38]);
  rect = undefined;
  lamps.paint(ctx, v => v.set(40, 30, 0, -1), 800, 520, true);
  assert.equal(rect, undefined);
});

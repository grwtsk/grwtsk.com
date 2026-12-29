import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferAttribute, BufferGeometry, Color, PerspectiveCamera, PointLight } from 'three';
import { pointLights } from '../src/colonization/point-lights.js';

function fixture(t, xyz) {
  const lamps = pointLights(), points = new BufferGeometry();
  points.setAttribute('position', new BufferAttribute(new Float32Array(xyz.flat()), 3));
  const rgb = new Float32Array(xyz.length * 3);
  points.setAttribute('radiance', new BufferAttribute(rgb, 3));
  points.setDrawRange(1, xyz.length - 1);
  const emitters = [];
  const camera = new PerspectiveCamera(90, 800 / 520);
  const drawing = { light: { emitters }, points };
  const draw = (dark = true) => lamps.update(drawing, dark, 800, 520, camera);
  const active = () => lamps.group.children.filter(o => o instanceof PointLight && o.visible);
  const halos = lamps.group.children.find(o => o.isMesh);
  t.after(() => { points.dispose(); lamps.dispose(); });
  return { lamps, drawing, emitters, camera, rgb, draw, active, halos };
}

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, actual + ' vs ' + expected);

test('Three point lights fall off in three dimensions and never color hidden or self receivers', t => {
  // The root and the unborn tip are in range. The samples along Z all
  // project to the same pixel despite their different physical distances.
  const { lamps, drawing, emitters, rgb, draw, active, halos } = fixture(t, [
    [0, 0, 0], [0, 0, -0.01], [0, 0, 0.01], [0, 0, 0.03],
    [0, 0, 0.09], [0, 0, 0.13], [0, 0, -0.01], [0, 0, 0],
  ]);
  drawing.points.setDrawRange(1, 6);
  const tip = { color: new Color(1, 0.2, 0), power: 1, radius: 0.02 };
  emitters[0] = emitters[1] = emitters[7] = tip;
  draw();
  const [lamp] = active();
  assert.equal(lamp.decay, 2);
  near(lamp.distance, 2 * tip.radius);
  near(lamp.intensity, tip.radius ** 2);
  assert.equal(lamp.parent, lamps.group);
  assert.ok(halos.geometry.isInstancedBufferGeometry);
  assert.equal(halos.geometry.instanceCount, 1);
  assert.equal(halos.material.uniforms.viewportCss.value.x, 800);
  assert.ok(lamp.position.z < 0);
  for (const i of [0, 1, 4, 5, 7]) {
    for (const c of [0, 1, 2]) near(rgb[3 * i + c], 0);
  }
  near(rgb[6], 0.5);
  near(rgb[7], 0.1);
  near(rgb[8], 0);
  near(rgb[9], 0);
  near(rgb[18], 1);
  const weak = rgb[6];
  tip.power = 2;
  draw();
  near(rgb[6], 2 * weak);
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
  assert.equal(halos.visible, false);
  emitters[1] = { ...tip, power: 0 };
  draw();
  assert.equal(active().length, 0);
  emitters[1] = { ...tip, power: 0.5 };
  draw();
  assert.equal(active()[0], lamp);
});

test('wire receivers at a bud receive full radiance, even at a matching buffer index', t => {
  const { drawing, rgb, emitters, draw } = fixture(t, [[0, 0, 0], [0, 0, 0]]);
  emitters[1] = { power: 2, radius: 0.125, color: new Color(0, 1, 0) };
  const position = { array: Float32Array.of(0, 0, 0, 0, 0, 0, 0.125, 0, 0), count: 3 };
  const radiance = { array: new Float32Array(9) };
  drawing.illuminate = receive => receive({ attributes: { position, radiance },
    drawRange: { start: 1, count: 2 } });
  draw();
  assert.ok(rgb.every(v => v === 0));
  assert.deepEqual([...radiance.array], [0, 0, 0, 0, 2, 0, 0, 1, 0]);
  emitters.length = 0;
  draw();
  assert.ok(radiance.array.every(v => v === 0));
});

test('interference peaks follow the moving cubic, fade and disappear when rewound', t => {
  const { drawing, draw, active, halos } = fixture(t, [[0, 0, 0]]);
  const peaks = new Float32Array([0.137, 1, 0, 0, 0.25, 0.02, 0.62, 0, 1, 0, 1, 0.05]);
  // The controls produce x=t, y=3t(1-t), z=t³.
  const links = drawing.links = { quads: { instanceCount: 1 },
    positions: [0, 0, 0, 1, 0, 1], handles: [1 / 3, 1, 0, 2 / 3, 1, 0],
    emission: [peaks] };
  draw();
  const sources = active();
  assert.equal(sources.length, 2);
  for (const [i, lamp] of sources.entries()) {
    const t = peaks[6 * i], radius = peaks[6 * i + 5];
    near(lamp.position.x, t);
    near(lamp.position.y, 3 * t * (1 - t));
    near(lamp.position.z, t ** 3);
    near(lamp.color.toArray()[i], 1);
    near(lamp.intensity / radius ** 2, peaks[6 * i + 4]);
    near(lamp.distance, 2 * radius);
    near(halos.geometry.attributes.centerRadius.getX(i), t);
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
  assert.equal(halos.geometry.instanceCount, 1);
  assert.equal(sources[1].intensity, 0);
  links.quads.instanceCount = 0;
  draw();
  assert.equal(active().length, 0);
});

test('bridges can independently have no peaks, one peak, or many nonuniform peaks', t => {
  const { drawing, draw, active, halos, rgb } = fixture(t, [[0, 0, 0], [2.11, 0, 0]]);
  const ts = [0.11, 0.26, 0.4, 0.46, 0.53, 0.71, 0.95];
  const many = new Float32Array(ts.flatMap((x, i) => [x, 0, 0, 1, i + 1, 0.01]));
  const emission = [new Float32Array([0.9, 1, 0, 0, 1, 0.01]), undefined, many];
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
  near(rgb[5], 1);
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
  const positions = Array.from({ length: 1891 }, (_, j) =>
    [j % 13, Math.floor(j / 13) % 13, Math.floor(j / 169)].map(x => x / 13));
  const { emitters, active, halos, drawing, draw, lamps } = fixture(t, positions);
  for (let i = 1; i < positions.length; i++) {
    emitters[i] = { color: new Color(0, 1, 0), power: 1, radius: 0.05 };
    if (i === 1) draw();
  }
  draw();
  assert.equal(active().length, positions.length - 1);
  assert.equal(halos.geometry.instanceCount, positions.length - 1);
  assert.equal(halos.material.uniforms.viewportCss.value.y, 520);
  const pool = active();
  drawing.points.setDrawRange(1, 0);
  draw();
  assert.equal(active().length, 0);
  assert.equal(halos.geometry.instanceCount, 0);
  drawing.points.setDrawRange(1, positions.length - 1);
  draw();
  assert.equal(active().length, pool.length);
  for (const [i, lamp] of active().entries()) assert.equal(lamp, pool[i]);
  let disposed = 0;
  halos.geometry.addEventListener('dispose', () => disposed++);
  halos.material.addEventListener('dispose', () => disposed++);
  lamps.dispose();
  assert.equal(disposed, 2);
  assert.equal(lamps.group.children.length, 0);
});

test('WebGL and Canvas project physical radii through zoom and clip depth', t => {
  const { lamps, emitters, halos, camera, draw } = fixture(t, [[0, 0, 0], [0, 0, -2]]);
  emitters[1] = { power: 1, radius: 0.125, color: new Color(0, 0, 1) };
  const ctx = { save() {}, restore() {}, fillRect(...args) { this.rect = args; },
    createRadialGradient(x, y, r, cx, cy, radius) {
      assert.deepEqual([x, y, r, cx, cy], [40, 30, 0, 40, 30]);
      this.radius = radius;
      this.alpha = new Map();
      return { addColorStop: (at, color) => this.alpha.set(at, parseInt(color.slice(-2), 16)) };
    },
  };
  for (const [zoom, depth] of [[1, 2], [1, 4], [2, 4]]) {
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
    draw(false);
    lamps.paint(ctx, v => v.set(40, 30, 0, depth), 800, 520, false);
    assert.equal(ctx.globalCompositeOperation, 'source-over');
    const radius = 2 * emitters[1].radius * 260 * zoom / depth;
    near(halos.geometry.attributes.centerRadius.getW(0) / depth, radius);
    near(ctx.radius, radius);
    assert.deepEqual(ctx.rect, [40 - radius, 30 - radius, 2 * radius, 2 * radius]);
    near(ctx.globalAlpha, 0.5);
    assert.equal(ctx.alpha.get(0), 255);
    assert.equal(ctx.alpha.get(0.5), 128);
    assert.equal(ctx.alpha.get(1), 0);
  }
  emitters[1].power = 1e-5;
  draw();
  lamps.paint(ctx, v => v.set(40, 30, 0, 1), 800, 520, true);
  near(ctx.globalAlpha, Math.sqrt(1e-5) / (1 + Math.sqrt(1e-5)));
  assert.equal(ctx.globalAlpha, halos.geometry.attributes.emission.getW(0));
  ctx.rect = undefined;
  lamps.paint(ctx, v => v.set(40, 30, 0, -1), 800, 520, true);
  assert.equal(ctx.rect, undefined);
});

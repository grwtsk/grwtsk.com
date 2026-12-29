import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferAttribute, BufferGeometry, Color, PerspectiveCamera, PointLight } from 'three';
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
  const drawing = { light: { emitters }, points, contacts: new Set() };
  const draw = (dark = true) => {
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    lamps.update(drawing, dark, width, height, camera);
  };
  const active = () => lamps.group.children.filter(o => o instanceof PointLight && o.visible);
  const halos = lamps.group.children.find(o => o.isMesh);
  t.after(() => { points.dispose(); lamps.dispose(); });
  return { lamps, drawing, emitters, camera, rgb, draw, active, halos };
}

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, actual + ' vs ' + expected);
const neutral = ({ r, g, b }) => r === g && g === b;

function volume(halos) {
  const texture = halos.material.uniforms.volume.value;
  assert.ok(texture.isDataTexture);
  const { data, width, height } = texture.image;
  assert.ok(width > 0 && height > 0);
  assert.equal(data.BYTES_PER_ELEMENT, 1);
  assert.equal(data.length, 4 * width * height);
  return texture.image;
}

function pixel(halos, u, v) {
  const { data, width, height } = volume(halos);
  const j = 4 * (Math.floor(u * width) + width * Math.floor(v * height));
  return { r: data[j], g: data[j + 1], b: data[j + 2], a: data[j + 3] };
}

test('Three point lights fall off in three dimensions and never color hidden or self receivers', t => {
  // The root and the unborn tip are in range. The samples along Z all
  // project to the same pixel despite their different physical distances.
  const { lamps, drawing, emitters, rgb, draw, active, halos } = fixture(t, [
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
  assert.ok(halos.material.transparent);
  assert.equal(lamps.group.children.filter(o => o.isMesh).length, 1);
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
  emitters[1] = { power: 2, radius: 0.125, color: new Color(0, 1, 0), phase: [0, 1] };
  drawing.contacts.add(1);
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
  const { drawing, draw, active, halos, rgb } = fixture(t, [[0, 0, 0], [2.11, 0, 0]]);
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
  assert.equal(halos.visible, false);
});

test('the glow pass grows without a light quota and releases its GPU resources', t => {
  const positions = Array.from({ length: 1891 }, (_, j) =>
    [j % 13, Math.floor(j / 13) % 13, Math.floor(j / 169)].map(x => x / 13));
  const { emitters, active, halos, drawing, draw, lamps } = fixture(t, positions);
  for (let i = 1; i < positions.length; i++) {
    emitters[i] = { color: new Color(0, 1, 0), power: 1, radius: 0.015, phase: [1, 0] };
    if (i === 1) draw();
  }
  draw();
  assert.equal(active().length, positions.length - 1);
  assert.equal(lamps.group.children.filter(o => o.isMesh).length, 1);
  assert.ok(volume(halos).data.some((v, i) => i % 4 === 3 && v));
  const pool = active();
  assert.ok(pool.every(lamp => lamp.intensity > 0 && neutral(lamp.color)));
  drawing.points.setDrawRange(1, 0);
  draw();
  assert.equal(active().length, 0);
  assert.equal(halos.visible, false);
  drawing.points.setDrawRange(1, positions.length - 1);
  draw();
  assert.equal(active().length, pool.length);
  for (const [i, lamp] of active().entries()) assert.equal(lamp, pool[i]);
  let disposed = 0;
  halos.geometry.addEventListener('dispose', () => disposed++);
  halos.material.addEventListener('dispose', () => disposed++);
  halos.material.uniforms.volume.value.addEventListener('dispose', () => disposed++);
  lamps.dispose();
  assert.equal(disposed, 3);
  assert.equal(lamps.group.children.length, 0);
});

test('buds illuminate outside the square and regain neutral light immediately on exit', t => {
  const { drawing, emitters, halos, draw, active, rgb } = fixture(t, [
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
  // At depth two with a 90° vertical field of view, (-0.75, 0.5)
  // projects to (3/8, 3/8) on the top-to-bottom texture.
  const rim = pixel(halos, 0.375, 0.375);
  assert.ok(rim.a > 0 && neutral(rim));
  const lit = pixel(halos, 0.5, 0.5);
  assert.ok(lit.a > 0 && lit.r > lit.g);
  drawing.contacts.clear();
  draw();
  assert.ok(neutral(center.color) && center.intensity > 0);
  assert.ok(rgb[12] > 0 && rgb[12] === rgb[13] && rgb[12] === rgb[14]);
  const exited = pixel(halos, 0.5, 0.5);
  assert.ok(exited.a > 0 && neutral(exited));
  assert.deepEqual(emitters[2].color.toArray(), [1, 0, 0]);
});

test('a moving bridge peak takes its hue only while projected into the square', t => {
  const { drawing, camera, halos, draw, active } = fixture(t, [[0, 0, 0]]);
  drawing.links = { quads: { instanceCount: 1 },
    positions: [-0.75, 0, 0, 0.75, 0, 0], handles: [-0.25, 0, 0, 0.25, 0, 0],
    emission: [Float32Array.of(0.5, 0, 0, 1, 1, 0.0625)],
    phases: [Float64Array.of(0, 0, 0, 0, 0, 1)] };
  draw();
  const [lamp] = active();
  near(lamp.position.x, 0);
  assert.ok(lamp.color.b > lamp.color.r);
  const lit = pixel(halos, 0.5, 0.5);
  assert.ok(lit.a > 0 && lit.b > lit.r);
  // Center 19.2px from the middle. Its 4px half-power radius still
  // intersects the square, which extends 16.64px in each direction.
  camera.position.x = 0.3;
  draw();
  assert.ok(lamp.color.b > lamp.color.r);
  camera.position.x = 0.75;
  draw();
  assert.equal(active()[0], lamp);
  assert.ok(lamp.intensity > 0 && neutral(lamp.color));
  const exited = pixel(halos, 0.375, 0.5);
  assert.ok(exited.a > 0 && neutral(exited));
});

test('opposite phases cancel in a common volume but stay visible at separate depths', t => {
  const { drawing, emitters, halos, draw } = fixture(t, [[0, 0, 0], [0, 0, 0], [0, 0, 0]]);
  emitters[1] = { power: 1, radius: 0.125, color: new Color(1, 0, 0), phase: [1, 0] };
  emitters[2] = { ...emitters[1] };
  drawing.contacts = new Set([1, 2]);
  draw();
  assert.ok(pixel(halos, 0.5, 0.5).a > 0);
  emitters[2].phase = [-1, 0];
  draw();
  assert.ok(!halos.visible || pixel(halos, 0.5, 0.5).a === 0);
  drawing.points.attributes.position.setZ(2, -1);
  draw();
  assert.ok(halos.visible && pixel(halos, 0.5, 0.5).a > 0);
});

test('the volume projects physical radii through zoom and clip depth', t => {
  const { emitters, halos, camera, draw } = fixture(t, [[0, 0, 0], [0, 0, 0]]);
  emitters[1] = { power: 1, radius: 0.25, color: new Color(0, 0, 1), phase: [1, 0] };
  function diameter(zoom, depth) {
    camera.zoom = zoom;
    camera.position.z = depth;
    draw(false);
    const image = volume(halos);
    const row = Math.floor(image.height / 2) * image.width;
    let extent = 0;
    for (let i = 0; i < image.width; i++) if (image.data[4 * (row + i) + 3]) extent++;
    return extent * width / image.width;
  }
  const close = diameter(1, 2), far = diameter(1, 4), zoomed = diameter(2, 4);
  assert.ok(far > 0 && close > far);
  assert.ok(Math.abs(close - 2 * far) <= 3 * width / volume(halos).width);
  assert.ok(Math.abs(zoomed - close) <= 2 * width / volume(halos).width);
  camera.position.z = -2;
  draw();
  assert.ok(!halos.visible || !volume(halos).data.some((v, i) => i % 4 === 3 && v));
});

test('Canvas composites the same volume bytes as WebGL in a single pass', t => {
  const { lamps, emitters, drawing, halos, draw } = fixture(t, [[0, 0, 0], [0, 0, 0], [0, 0.5, 0]]);
  emitters[1] = { power: 1, radius: 0.125, color: new Color(0, 1, 0), phase: [1, 0] };
  emitters[2] = { power: 2, radius: 0.125, color: new Color(1, 0, 0), phase: [0, 1] };
  drawing.contacts.add(1);
  draw();
  const image = volume(halos);
  let uploaded, draws = 0;
  const surface = {
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(4 * w * h) }),
    putImageData(data, x, y) { assert.deepEqual([x, y], [0, 0]); uploaded = data; },
  };
  const scratch = { getContext: () => surface };
  const doc = { createElement(tag) { assert.equal(tag, 'canvas'); return scratch; } };
  const ctx = { canvas: { ownerDocument: doc }, save() {}, restore() {},
    drawImage(canvas, ...args) {
      assert.equal(canvas, scratch);
      assert.deepEqual(args, [0, 0, width, height]);
      draws++;
    },
  };
  lamps.paint(ctx, undefined, width, height, true);
  assert.equal(draws, 1);
  assert.equal(uploaded.width, image.width);
  assert.equal(uploaded.height, image.height);
  assert.deepEqual(Buffer.from(uploaded.data), Buffer.from(image.data));
});

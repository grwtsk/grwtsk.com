import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferAttribute, BufferGeometry, Color, OrthographicCamera, Vector3 } from 'three';
import { pointLights } from '../src/colonization/point-lights.js';
import { circleRadius, touches } from '../src/colonization/circular-contact.js';
import {
  absorbed, ambientTint, luminance, referenceDiameter, sourceAt, volumeColor, whitePoint,
} from '../src/colonization/transfer.js';

const radius = 1 / 16;
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-8, x + ' vs ' + y);

function scene(t, buds) {
  const lamps = pointLights(), points = new BufferGeometry();
  const xyz = Float32Array.from(buds.flatMap(({ position }) => position));
  points.setAttribute('position', new BufferAttribute(xyz, 3));
  points.setAttribute('radiance', new BufferAttribute(new Float32Array(xyz.length), 3));
  points.setAttribute('emission', new BufferAttribute(new Float32Array(xyz.length), 3));
  const emitters = buds.map(({ rgb }) =>
    ({ radius, steady: 1, power: 1, phase: [1, 0], color: new Color(...rgb) }));
  const drawing = { points, contacts: new Set(),
    light: { emitters, restingVolume: buds.length * (2 * radius) ** 3 } };
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  const triggerRadius = circleRadius({ width: 512, height: 512, focusCircle: { pixels: 32 } });
  drawing.projection = { triggerRadius };
  const projected = p => new Vector3(...p).project(camera);
  const touchesCircle = (p, r) => {
    const { x, y } = projected(p);
    return touches(256 * x, 256 * y, 256 * r, triggerRadius);
  };
  function draw(cameraX = 0, count = buds.length) {
    camera.position.set(cameraX, 0, 3);
    camera.updateMatrixWorld();
    points.setDrawRange(0, count);
    drawing.contacts.clear();
    for (let i = 0; i < count; i++)
      if (touchesCircle(buds[i].position, radius)) drawing.contacts.add(i);
    lamps.update(drawing, true, 512, 512, camera);
  }
  function read(p) {
    const { sample, sampleRGB } = lamps.ambient.userData;
    const out = new Float64Array(5).fill(-1);
    sampleRGB(...p, out, 1);
    const [before, r, g, b, after] = out;
    assert.equal(before, -1);
    assert.equal(after, -1);
    assert.ok([r, g, b].every(v => Number.isFinite(v) && v >= 0));
    near(sample(...p), 0.2126 * r + 0.7152 * g + 0.0722 * b);
    return [r, g, b];
  }
  t.after(() => { lamps.dispose(); points.dispose(); });
  return { draw, read, drawing, emitters, touchesCircle, lamps };
}

test('the circle selects the source while its diffuse color reaches beyond it', t => {
  const origin = [0, 0, 0], receiver = [0.25, 0, 0];
  const { draw, read, touchesCircle } = scene(t, [{ position: origin, rgb: [1, 0.25, 0] }]);
  draw();
  assert.ok(touchesCircle(origin, radius) && !touchesCircle(receiver, radius));
  assert.ok(receiver[0] > 2 * radius, 'beyond the direct wave');
  const [r, g, b] = read(receiver);
  assert.ok(r > 0 && r < read(origin)[0]);
  near(g, r / 4);
  near(b, 0);
  draw(0.25);
  assert.ok(!touchesCircle(origin, radius) && touchesCircle(receiver, radius));
  for (const channel of read(receiver)) near(channel, 0.2126 * r + 0.7152 * g);
  draw();
  assert.deepEqual(read(receiver), [r, g, b]);
});

test('only the channel shared by two buds follows their relative complex phase', t => {
  const { draw, read, emitters } = scene(t, [
    { position: [0, 0, 0], rgb: [1, 1, 0] },
    { position: [0, 0, 0], rgb: [1, 0, 1] },
  ]);
  for (const phase of [0, Math.PI / 3, Math.PI / 2, Math.PI]) {
    emitters[1].phase = [Math.cos(phase), Math.sin(phase)];
    draw();
    for (const p of [[0, 0, 0], [0.125, -0.125, 0.125]]) {
      const [r, g, b] = read(p);
      assert.ok(g > 0);
      near(b, g);
      near(r, (2 + 2 * Math.cos(phase)) * g);
    }
  }
});

test('an overlap between two direct wavefronts colors the ambient field beyond both', t => {
  // Neither bud is within the other's support, but the two spheres overlap.
  const { draw, read, emitters, drawing } = scene(t, [
    { position: [0, 0, -1.5 * radius], rgb: [1, 1, 0] },
    { position: [0, 0, 1.5 * radius], rgb: [1, 0, 1] },
  ]);
  function measure(phase) {
    emitters[1].phase = phase;
    draw();
    assert.ok(drawing.points.attributes.radiance.array.every(value => value === 0));
    return read([0.25, 0, 0]);
  }
  const plus = measure([1, 0]), base = measure([0, 1]), minus = measure([-1, 0]);
  assert.ok(plus[0] > base[0] && base[0] > minus[0] && minus[0] > 0);
  near(plus[0] + minus[0], 2 * base[0]);
  for (const c of [1, 2]) {
    near(plus[c], base[c]);
    near(minus[c], base[c]);
  }
});

test('a shared-zero bridge peak reinforces, cancels and meets a bud in quadrature by channel', t => {
  const { draw, read, drawing } = scene(t, [{ position: [0, 0, 0], rgb: [1, 1, 1] }]);
  const receiver = [0.125, 0.125, -0.125];
  draw();
  const [one] = read(receiver);
  assert.ok(one > 0);
  // The midpoint of this cubic coincides with the bud.
  drawing.links = { quads: { instanceCount: 1 },
    positions: [-0.5, 0, 0, 0.5, 0, 0], handles: [-0.25, 0, 0, 0.25, 0, 0],
    emission: [[0.5, 1, 1, 1, 1, radius]], phases: [[1, 0, -1, 0, 0, 1]] };
  draw();
  const [r, g, b] = read(receiver);
  near(r, 4 * one);
  near(g, 0);
  near(b, 2 * one);
});

test('projected neighbors at different depths keep distinct hues through rewind and replay', t => {
  const { draw, read } = scene(t, [
    { position: [0, 0, 0.5], rgb: [1, 0, 0] },
    { position: [0, 0, -0.5], rgb: [0, 0, 1] },
  ]);
  const front = [0.15, 0, 0.5], back = [0.15, 0, -0.5];
  draw();
  const a = read(front), b = read(back);
  assert.ok(a[0] > a[2] && b[2] > b[0]);
  draw(0, 0);
  for (const p of [front, back]) assert.deepEqual(read(p), [0, 0, 0]);
  draw();
  assert.deepEqual(read(front), a);
  assert.deepEqual(read(back), b);
});

test('the emission buffer follows each wave power and clears silent and hidden slots', t => {
  const { draw, drawing, emitters, lamps } = scene(t, [
    { position: [0, 0, 0], rgb: [1, 0.25, 0] },
    { position: [0.5, 0, 0], rgb: [0, 0.5, 1] },
  ]);
  const { emission, radiance } = drawing.points.attributes;
  emitters[0].phase = [-0.6, 0.8];
  emitters[0].power = 2.5;
  emitters[1].phase = [0, -1];
  function check(x, count = 2) {
    const version = emission.version;
    draw(x, count);
    assert.ok(emission.version > version);
    const expected = new Float32Array(6);
    for (const lamp of lamps.group.children) {
      if (!lamp.isPointLight || !lamp.visible) continue;
      const { wave, slot } = lamp.userData;
      for (let c = 0; c < 3; c++)
        expected[3 * slot + c] = wave[2 * c] ** 2 + wave[2 * c + 1] ** 2;
    }
    assert.deepEqual(emission.array, expected);
    assert.ok(radiance.array.every(v => v === 0), 'an isolated source never receives its own direct light');
  }
  check(0);
  assert.deepEqual([...emission.array.slice(0, 3)], [2.5, 0.625, 0]);
  emitters[0].power = 0;
  check(0.5);
  assert.deepEqual([...emission.array], [0, 0, 0, 0, 0.5, 1]);
  check(0, 0);
  assert.ok(emission.array.every(v => v === 0));
});

test('self emission is added to albedo times direct and ambient illumination in linear RGB', () => {
  const pair = (...rgb) => new BufferAttribute(Float32Array.of(0, 0, 0, ...rgb), 3);
  const attributes = {
    emission: pair(0.75, 0.25, 0),
    color: pair(0, 0.25, 0.5),
    radiance: pair(1, 0.5, 2),
    ambient: pair(2, 0.5, 0.25),
  };
  const out = [0, 0, 0];
  sourceAt(attributes, 1, out);
  assert.deepEqual(out, [0.75, 0.5, 1.125]);
  sourceAt(attributes, 0, out);
  assert.deepEqual(out, [0, 0, 0]);
});

test('optical depth follows the sphere chord and increases with physical diameter', () => {
  const d = referenceDiameter;
  near(absorbed(d, 0), 1 - Math.exp(-1));
  near(absorbed(d, 0.6), 1 - Math.exp(-0.8));
  near(absorbed(2 * d, 0), 1 - Math.exp(-2));
  for (const b of [1, 1.1]) assert.equal(absorbed(d, b), 0);
  const levels = [0, 1e-6, 0.25, 1, 2, 10].map(scale => absorbed(scale * d, 0.5));
  for (let i = 1; i < levels.length; i++) assert.ok(levels[i] > levels[i - 1]);
});

test('visible center luminance sets one white point, with a white core and grey interior', () => {
  const rgb = (...values) => new BufferAttribute(Float32Array.from(values), 3);
  const attributes = {
    emission: rgb(0.5, 0.5, 0.5, 1, 0.25, 0, 40, 40, 40),
    color: rgb(0, 0, 0, 1, 0.5, 0, 0, 0, 0),
    radiance: rgb(0, 0, 0, 0.5, 0.25, 0, 0, 0, 0),
    ambient: rgb(0, 0, 0, 0.5, 0.25, 0, 0, 0, 0),
    diameter: new BufferAttribute(Float32Array.of(referenceDiameter, referenceDiameter, referenceDiameter), 1),
  };
  const d = attributes.diameter.getX(1);
  const white = whitePoint(attributes, [{ i: 1 }, { i: 0 }]);
  near(white, (0.2126 * 2 + 0.7152 * 0.5) * absorbed(d, 0));
  assert.equal(whitePoint(attributes, []), 0);
  assert.ok(whitePoint(attributes, [{ i: 2 }]) > white);
  const source = sourceAt(attributes, 1, [0, 0, 0]);
  const ray = b => volumeColor(source, d, b, white, new Color());
  assert.equal(ray(0).getHexString(), 'ffffff');
  const inner = ray(0.8);
  assert.ok(inner.r === inner.g && inner.g === inner.b && inner.r > 0 && inner.r < 1);
  const levels = [0, 0.2, 0.5, 0.8, 0.95, 1].map(b => luminance(...ray(b).toArray()));
  for (let i = 1; i < levels.length; i++) assert.ok(levels[i] < levels[i - 1]);
  near(levels.at(-1), 0);
  const weaker = sourceAt(attributes, 0, [0, 0, 0]);
  assert.ok(volumeColor(weaker, d, 0, white, new Color()).r < 1);
  // A shorter chord makes the higher-power source lose the white point.
  attributes.diameter.setX(1, d / 4);
  const shifted = whitePoint(attributes, [{ i: 0 }, { i: 1 }]);
  near(shifted, 0.5 * absorbed(d, 0));
  assert.equal(volumeColor(weaker, d, 0, shifted, new Color()).getHexString(), 'ffffff');
});

test('the transfer stays finite and in gamut from zero emission through strong reinforcement', () => {
  const color = new Color();
  for (const white of [0, 1e-10, 1, 1e6]) {
    let previous = 0;
    for (const power of [0, 1e-12, 0.25, 0.5, 1, 1e6]) {
      volumeColor([0, power / 4, power], referenceDiameter, 0.2, white, color);
      const rgb = color.toArray();
      assert.ok(rgb.every(c => Number.isFinite(c) && c >= -1e-12 && c <= 1 + 1e-12));
      const y = luminance(...rgb);
      if (!white || !power) assert.equal(y, 0);
      assert.ok(y >= previous);
      previous = y;
    }
  }
});

test('displaying the ambient tint preserves luminance, hue and neutral grays', () => {
  for (const rgb of [[0, 0, 0], [0.6, 0.6, 0.6], [2, 0, 0], [0.32, 0.3, 0.31], [0.300001, 0.3, 0.3]]) {
    const value = [...rgb], y = luminance(...rgb);
    near(ambientTint(value, 0), y);
    near(luminance(...value), y);
    assert.ok(value.every(c => c >= 0 && Number.isFinite(c)));
    if (rgb[0] === rgb[1]) assert.deepEqual(value, rgb);
    else {
      assert.ok(value[0] - value[1] >= rgb[0] - rgb[1]);
      near((value[2] - value[1]) / (value[0] - value[1]), (rgb[2] - rgb[1]) / (rgb[0] - rgb[1]));
    }
  }
});

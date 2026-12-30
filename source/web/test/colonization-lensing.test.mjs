import assert from 'node:assert/strict';
import test from 'node:test';
import { OrthographicCamera, PerspectiveCamera } from 'three';
import { createGravity } from '../src/colonization/gravity.js';
import { createLens } from '../src/colonization/lensing.js';

const near = (a, b, tol = 1e-8) => assert.ok(Math.abs(a - b) <= tol, a + ' vs ' + b);
const box = (sample, cells = 8) => ({ cells, width: 2, spacing: 2 / cells, sample });

test('Born displacements weight only foreground acceleration perpendicular to the ray', () => {
  const eye = new OrthographicCamera();
  eye.position.z = 5;
  const field = box((x, y, z, out) => {
    assert.ok(Math.abs(z) <= 1, 'no duplicate foreground boxes');
    out[0] = -1;
    out[1] = 2;
    out[2] = 7;
  });
  const lens = createLens(field, 10);
  assert.equal(lens.update(eye), lens.data);
  for (const z of [-1, -0.25, 0, 0.5, 1]) {
    const ray = lens.offset(0, 0, z, []);
    near(ray[0], ((1 - z) / 10) ** 2);
    near(ray[1], -2 * ray[0]);
    near(ray[2], 0);
  }
  eye.position.z = 50;
  lens.update(eye);
  near(lens.offset(0, 0, 0, [])[0], 0.01);
  eye.position.z = 0.66;
  lens.update(eye);
  near(lens.offset(0, 0, 0, [])[0], (0.66 / 10) ** 2);
  near(lens.offset(0, 0, 0.75, [])[0], 0);
});

test('a softened point mass shifts sources outward and converges under refinement', () => {
  const eye = new OrthographicCamera();
  eye.position.z = 4;
  const impact = 0.5, core = 0.25, q = impact ** 2 + core ** 2;
  // Integrate (z+1) b / (b² + a² + z²)^(3/2) from -1 to 1.
  const exact = 4 * impact / (20 ** 2 * q * Math.sqrt(1 + q));
  function bend(cells, mass = 1, speed = 20) {
    const field = box((x, y, z, out) => {
      const scale = -mass / (x * x + y * y + z * z + core ** 2) ** 1.5;
      out[0] = scale * x;
      out[1] = scale * y;
      out[2] = scale * z;
    }, cells);
    const lens = createLens(field, speed);
    lens.update(eye);
    const right = lens.offset(impact, 0, -1, [])[0];
    assert.ok(right > 0);
    near(lens.offset(-impact, 0, -1, [])[0], -right);
    near(lens.offset(0, 0, -1, [])[0], 0);
    return right;
  }
  const coarse = bend(8), fine = bend(16);
  assert.ok(Math.abs(fine - exact) < Math.abs(coarse - exact) / 3);
  near(fine, exact, 5e-6);
  near(bend(8, 2), 2 * coarse);
  near(bend(8, 1, 40), coarse / 4);
});

test('periodic gravity bends distant tips more, without changing the physical field', () => {
  const field = createGravity(8), h = field.spacing, lens = createLens(field, 10);
  const eye = new OrthographicCamera();
  eye.position.z = 4;
  function bend(mass) {
    field.begin();
    field.deposit(0, 0, 0, mass);
    field.solve();
    const potential = field.potential.slice();
    const before = field.sample(h, 0, 0, []);
    lens.update(eye);
    assert.deepEqual(field.potential, potential);
    assert.deepEqual(field.sample(h, 0, 0, []), before);
    const far = lens.offset(h, 0, -h, [])[0];
    if (mass) {
      assert.ok(before[0] < 0, 'mass pulls the material toward the origin');
      assert.ok(far > lens.offset(h, 0, h, [])[0], 'longer foreground column');
      near(lens.offset(-h, 0, -h, [])[0], -far);
      near(lens.offset(0, 0, -h, [])[0], 0);
    }
    return far;
  }
  const deflection = bend(1);
  assert.ok(deflection > 0);
  near(bend(2), 2 * deflection);
  near(bend(0), 0);
});

test('perspective rays follow the eye and clear on zero field, camera coincidence and rewind', () => {
  const eye = new PerspectiveCamera();
  const field = box((x, y, z, out) => {
    out[0] = -1;
    out[1] = out[2] = 0;
  });
  const lens = createLens(field, 10);
  eye.position.set(0, 0, 4);
  lens.update(eye);
  near(lens.offset(0, 0, 0, [])[0], 0.01);
  eye.position.set(4, 0, 4);
  lens.update(eye);
  // The diagonal segment has length sqrt(2). Half the x acceleration
  // survives the transverse projection, as does an opposite z component.
  const [x, y, z] = lens.offset(0, 0, 0, []);
  near(x, 0.01);
  near(y, 0);
  near(z, -x);
  eye.position.set(4, 0, 0);
  lens.update(eye);
  near(lens.offset(0, 0, 0, [])[0], 0);
  eye.position.set(0, 0, 0);
  lens.update(eye);
  assert.ok(lens.data.every(Number.isFinite));
  assert.deepEqual(lens.offset(0, 0, 0, []), [0, 0, 0]);
  assert.ok(lens.data.some(Boolean));
  field.mass = 0;
  lens.update(eye);
  assert.ok(lens.data.every(v => v === 0));
  field.mass = 1;
  field.sample = (x, y, z, out) => out.fill(0);
  lens.update(eye);
  assert.ok(lens.data.every(v => v === 0));
});

test('CPU interpolation matches a clamped x-fastest RGBA corner volume', () => {
  const lens = createLens(box(() => {}, 4), 10);
  const { side, width, data } = lens;
  assert.equal(side, 5);
  assert.equal(width, 2);
  assert.equal(data.length, 4 * side ** 3);
  for (let z = 0; z < side; z++) for (let y = 0; y < side; y++) for (let x = 0; x < side; x++)
    data.set([x, y, x * y * z, 0], 4 * (x + side * (y + side * z)));
  const out = new Float64Array(3);
  assert.equal(lens.offset(-0.625, 0.125, 0.375, out), out);
  assert.deepEqual([...out], [0.75, 2.25, 0.75 * 2.25 * 2.75]);
  assert.deepEqual(lens.offset(2, 0, 3, []), [4, 2, 32]);
  assert.deepEqual(lens.offset(-2, -3, 0, []), [0, 0, 0]);
});

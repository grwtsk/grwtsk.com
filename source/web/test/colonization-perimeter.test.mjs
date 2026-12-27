import assert from 'node:assert/strict';
import test from 'node:test';
import { perimeterOrder, perimeterPoint } from '../src/colonization/perimeter.js';

test('the cyclic projection uses the largest bounded quotient and equal fibers', () => {
  for (const [n, d] of [[1, 1], [14, 14], [193, 1], [512, 128], [6_000_000, 192]]) {
    assert.equal(perimeterOrder(n), d);
    for (let j = d + 1; j <= 192; j++) assert.notEqual(n % j, 0);
    assert.equal(n % d, 0);
    const a = n - 1, b = Math.floor(n / 2);
    assert.equal(((a + b) % n) % d, ((a % d) + (b % d)) % d);
  }
  for (const n of [0, -1, 3.2, NaN, Infinity]) assert.throws(() => perimeterOrder(n), RangeError);
});

test('each generator step moves clockwise by one perimeter interval, wrapping past the top', () => {
  const steps = [[3, 1], [4, 1], [5, 1], [5, 2], [5, 3], [4, 3],
    [3, 3], [2, 3], [1, 3], [1, 2], [1, 1], [2, 1]];
  for (const [i, xy] of steps.entries()) {
    for (const offset of [-12, 0, 12]) assert.deepEqual(perimeterPoint(i + offset, 12, 6, 4, 1), xy);
  }
  assert.throws(() => perimeterPoint(0, 0, 6, 4), RangeError);
  assert.throws(() => perimeterPoint(0, 12, 6, 4, 2), RangeError);
});

test('opposite classes stay antipodal and evenly spaced by arc length after resize', () => {
  const count = perimeterOrder(6_000_000);
  for (const [width, height] of [[1280, 640], [391, 801], [515.5, 515.5]]) {
    const length = 2 * (width + height);
    for (let i = 0; i < count; i++) {
      const [x, y] = perimeterPoint(i, count, width, height);
      const [a, b] = perimeterPoint(i + count / 2, count, width, height);
      assert.ok(Math.abs(x + a - width) < 1e-10 && Math.abs(y + b - height) < 1e-10);
      assert.ok(x === 0 || x === width || y === 0 || y === height);
      const offset = y === 0 ? x : x === width ? width + y :
        y === height ? 2 * width + height - x : length - y;
      const arc = (length + offset - width / 2) % length;
      assert.ok(Math.abs(arc - i * length / count) < 1e-10);
    }
  }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { draw } from '../src/chamber/polar.js';
import { segments } from '../src/chamber/helix.js';

const phi = (1 + Math.sqrt(5)) / 2;
const mean = (Math.sqrt(phi) - 1 / Math.sqrt(phi)) / Math.log(phi);
function close(a, b) {
  assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
}

test('the projected helix stays centered and isotropic on resize and fractional pixel grids', t => {
  t.after(() => { delete globalThis.devicePixelRatio; });
  const levels = new Float64Array(88);
  let bounds, transform;
  const marks = [];
  const ctx = {
    beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {},
    setTransform(...matrix) { transform = matrix; },
    clearRect() { marks.length = 0; },
    arc(x, y) { marks.push({ x, y }); },
  };
  const canvas = { getBoundingClientRect: () => bounds, getContext: () => ctx };
  const voices = [2, 3, 13, 23, 43, 67, 83].map(prime => ({ prime, rank: prime % 88 }));
  const frame = { p: 43, voices };
  for (const [width, height, dpr, progress] of [
    [1281, 721, 1, 0], [331.5, 843.25, 2.625, 1], [843.25, 331.5, 1.25, 0],
    [513, 513, 4, 1], [300, 12, 2, 0.5],
  ]) {
    bounds = { width, height };
    globalThis.devicePixelRatio = dpr;
    draw(canvas, levels, false, false, frame, [], [], progress);
    const [sx, xy, yx, sy, cx, cy] = transform;
    close(sx * width / canvas.width, 1);
    close(sy * height / canvas.height, 1);
    close(xy, 0);
    close(yx, 0);
    close(cx * width / canvas.width, width / 2);
    close(cy * height / canvas.height, height / 2);
    const radius = Math.min(width, height) / (2 * phi);
    assert.equal(marks.length, voices.length);
    for (const [i, { x, y }] of marks.entries()) {
      const t = voices[i].rank / 88 - 0.5;
      const r = radius / mean * phi ** (progress - 0.5 - t);
      close(x, r * Math.sin(2 * Math.PI * t));
      close(y, -r * Math.cos(2 * Math.PI * t));
    }
  }
});

test('the chord approximation stays below a tenth of one physical pixel', () => {
  const step = 1 / 16;
  for (const radius of [0.5, 3, 20, 128, 512, 1920, 8192, 16384]) {
    const n = segments(radius, step);
    // Compare every segment midpoint with the exact exponential curve.
    const x = t => radius * Math.sin(2 * Math.PI * t) * phi ** -t;
    const y = t => -radius * Math.cos(2 * Math.PI * t) * phi ** -t;
    for (let i = 0; i < n; i++) {
      const a = step * i / n, b = step * (i + 1) / n;
      const error = f => (f(a) + f(b)) / 2 - f((a + b) / 2);
      assert.ok(Math.hypot(error(x), error(y)) < 0.1);
    }
  }
});

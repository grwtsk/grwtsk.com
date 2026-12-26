import assert from 'node:assert/strict';
import test from 'node:test';
import { draw } from '../src/chamber/polar.js';

function close(a, b) {
  assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
}

test('resizing keeps the present dial circular, centered and 1/φ of the shorter side', (t) => {
  t.after(() => { delete globalThis.devicePixelRatio; });
  const levels = Float64Array.from({ length: 88 }, (_, i) => i / 88);
  let bounds, transform;
  const marks = [];
  const ctx = {
    save() {}, restore() {}, rotate() {}, fillRect() {}, fillText() {},
    measureText(text) { return { width: text.length * 8 }; }, beginPath() {}, moveTo() {}, lineTo(x, y) { marks.push({ x, y, r: this.lineWidth / 2 }); }, stroke() {}, fill() {},
    setTransform(...matrix) { transform = matrix; },
    clearRect() { marks.length = 0; },
    arc(x, y, r) { marks.push({ x, y, r }); },
  };
  const canvas = { getBoundingClientRect: () => bounds, getContext: () => ctx };
  for (const [width, height, dpr, progress] of [
    [1281, 721, 1, 0], [331.5, 843.25, 2.625, 1], [843.25, 331.5, 1.25, 0],
    [513, 513, 4, 1], [300, 12, 2, 0],
  ]) {
    bounds = { width, height };
    globalThis.devicePixelRatio = dpr;
    draw(canvas, levels, progress * 21600, false);

    // Convert the rounded bitmap back to its displayed CSS dimensions.
    const [sx, xy, yx, sy, cx, cy] = transform;
    close(sx * width / canvas.width, 1);
    close(sy * height / canvas.height, 1);
    close(xy, 0);
    close(yx, 0);
    close(cx * width / canvas.width, width / 2);
    close(cy * height / canvas.height, height / 2);
    const outer = Math.min(width, height) / (1 + Math.sqrt(5));
    const rim = marks.findIndex(item => item.x === 0 && item.y === 0 && item.r === outer);
    assert.ok(rim >= 0);
    assert.ok(marks.some(item => item.r > outer), 'the helix extends in front of the present');
    for (const { x, y } of marks.slice(rim + 1, rim + 89)) {
      assert.ok(Math.hypot(x, y) <= outer && Math.hypot(x, y) >= 0.94 * outer);
    }
  }
});

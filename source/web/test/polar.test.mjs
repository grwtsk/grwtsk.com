import assert from 'node:assert/strict';
import test from 'node:test';
import { createField, drawField } from '../src/chamber/polar.js';

const tau = Math.PI * 2;

test('every vector path, including coincident ranks, reaches both crossings', () => {
  const count = 1464;
  const field = createField(count);
  for (let i = 0; i < count; i++) field.add(0.5, Math.floor(i / 2) / count, -0.7, 0.3);
  const frame = structuredClone(field.finish());
  for (const t of [0, 0.5, 1]) {
    let dots = 0, arcs = 0;
    const ctx = {
      beginPath() {}, moveTo() {}, stroke() {}, fill() {},
      arc(x, y, r, a, b) {
        if (a === 0 && b === tau) {
          const angle = Math.floor(dots / 2) / count - tau / 4 - t * 0.7;
          assert.ok(Math.abs(x - 100 * Math.cos(angle)) < 1e-10);
          assert.ok(Math.abs(y - 100 * Math.sin(angle)) < 1e-10);
          dots++;
        } else {
          arcs += b - a;
        }
      },
    };
    drawField(ctx, frame, 200, 1, t, false);
    assert.equal(dots, count);
    assert.ok(Math.abs(arcs - count * tau * 0.3) < 1e-8);
  }
  assert.throws(() => createField(count).finish(), /Incomplete/);
});

test('small windows color every arc and tip by its relative contribution in either theme', () => {
  const field = createField(4);
  for (const amplitude of [0, 1, 1, 10]) field.add(0.5, 0.6, 0.8, 0.4, amplitude * 1e-12);
  const frame = structuredClone(field.finish());
  assert.deepEqual([...frame.tones], [0, 64, 64, 196]);
  const themes = [];
  for (const dark of [false, true]) {
    const strokes = new Set(), fills = new Set();
    const ctx = {
      beginPath() {}, moveTo() {}, arc() {},
      stroke() { strokes.add(this.strokeStyle); },
      fill() { fills.add(this.fillStyle); },
    };
    drawField(ctx, frame, 200, 1, 0.35, dark);
    assert.equal(strokes.size, 3);
    assert.equal(fills.size, 3);
    themes.push([...strokes, ...fills]);
  }
  assert.notDeepEqual(themes[0], themes[1]);
});

test('both polar textures match a direct paint of every ramp and phase tip, including wrap', () => {
  const count = 8000;
  const field = createField(count);
  const modes = [];
  for (let i = 0; i < count; i++) {
    const radius = 0.11 + 0.78 * i / count;
    const phase = ((i * 19) % 43) * tau / 43;
    const delta = (i % 5 - 2) * tau / 4;
    const w = i % 2 ? (i % 17 + 1) / 17 : 1e-6;
    const amplitude = (i % 11) * 1e-10;
    field.add(radius, phase, delta, w, amplitude);
    modes.push({ radius, phase, delta, w, amplitude });
  }
  const { size, pixels, tones } = field.finish();
  const average = modes.reduce((s, m) => s + m.amplitude, 0) / count;
  const rows = size.length, cols = pixels.length / (4 * rows);
  assert.equal(size.reduce((sum, x) => sum + x, 0), count);
  for (const t of [0, 1]) {
    const ink = new Uint32Array(rows * cols);
    const blue = new Float64Array(rows * cols);
    const tipSum = new Float64Array(ink.length);
    const arcSum = new Float64Array(ink.length);
    for (const { radius, phase, delta, w, amplitude } of modes) {
      const y = Math.round(radius * (rows - 1));
      const n = Math.min(cols, 4 * y);
      const end = (Math.round((phase + t * delta) * n / tau) + n) % n;
      const length = Math.max(1, Math.round(n * w));
      ink[y * cols + end]++;
      tipSum[y * cols + end] += amplitude;
      for (let i = 0; i < length; i++) {
        const k = y * cols + (end + n - i) % n;
        blue[k] += 1 - i / length;
        arcSum[k] += (1 - i / length) * amplitude;
      }
    }
    for (let i = 0; i < ink.length; i++) {
      const y = Math.floor(i / cols);
      if (!size[y]) continue;
      const mean = size[y] / Math.min(cols, 4 * y);
      const j = 2 * (i + t * rows * cols);
      const arc = 255 * (1 - Math.exp(-blue[i] / (1.5 + 0.45 * size[y])));
      const dot = 255 * ink[i] / (ink[i] + 0.5 + 3 * mean);
      assert.ok(Math.abs(pixels[j] - arc) <= 0.500001);
      assert.ok(Math.abs(pixels[j + 1] - dot) <= 0.500001);
      if (blue[i]) {
        const value = arcSum[i] / blue[i];
        assert.ok(Math.abs(tones[j] - 255 * value / (value + average)) < 0.50001);
      }
      if (ink[i]) {
        const value = tipSum[i] / ink[i];
        assert.ok(Math.abs(tones[j + 1] - 255 * value / (value + average)) < 0.50001);
      }
    }
  }
});

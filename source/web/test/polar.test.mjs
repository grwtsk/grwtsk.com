import assert from 'node:assert/strict';
import test from 'node:test';
import { draw } from '../src/chamber/polar.js';
import { camera, helix, project } from '../src/chamber/helix.js';

const near = (x, y) => assert.ok(Math.abs(x - y) < 0.0001, x + ' != ' + y);
function paint({ levels = new Float64Array(88), reduced, progress = 0.5, turn = 0, history,
    queue, width = 800, height = 600 } = {}) {
  const marks = [], keys = [], trace = [];
  let transform;
  const context = {
    setTransform(...values) { transform = values; },
    clearRect() {}, beginPath() {}, fill() {},
    arc(x, y, radius) { marks.push({ x, y, radius }); },
    moveTo(x, y) { this.from = [x, y]; },
    lineTo(x, y) { this.to = [x, y]; },
    stroke() {
      assert.ok(this.lineWidth > 0 && this.lineWidth <= 1.3);
      const lines = this.lineWidth > 1 ? keys : Math.abs(this.lineWidth - 0.67) < 1e-5 ? trace : null;
      lines?.push({ from: this.from, to: this.to, color: this.strokeStyle, opacity: this.globalAlpha });
    },
  };
  const spectrum = { count: 6, bins: [1, 0, 2, 3], low: 238,
    power: [0.1, 0, 3, 1e-20], real: [0.3, 0, 1, 0], imag: [0, 0, 0.2, 0] };
  const frame = { p: 89, trace: spectrum, high: 330,
    voices: [{ prime: 83, rank: 83 }, { prime: 89, rank: 1 }] };
  const canvas = context.canvas = { getBoundingClientRect: () => ({ width, height }),
    getContext: name => name === '2d' ? context : null };
  const geometry = draw(canvas, levels, false, reduced, frame,
    history ? [spectrum] : [], queue ? [{ frame }, { frame }] : [], progress, turn);
  assert.equal(geometry.renderer, 'canvas');
  return { marks, trace, keys, geometry, canvas, transform };
}

test('only selected primes have dots and every occupied band crosses the same 3D spine', () => {
  const { marks, keys, trace, geometry } = paint();
  const view = camera(800, 600, 0, 0.5);
  assert.equal(marks.length, 2);
  assert.deepEqual(geometry.marks.map(m => m.prime), [83, 89]);
  for (const [i, rank] of [83, 1].entries()) {
    const p = project(view, helix(rank / 88 - 0.5));
    near(marks[i].x, p.x);
    near(marks[i].y, p.y);
    near(geometry.marks[i].z, p.z);
    assert.deepEqual(keys[i].to, [marks[i].x, marks[i].y]);
  }
  assert.equal(trace.length, 3);
  for (const [i, bin] of [3, 2, 0].entries()) {
    const p = project(view, helix((bin + 0.5) / 4 - 0.5));
    near(trace[i].to[0], p.x);
    near(trace[i].to[1], p.y);
  }
});

test('queued and historical spectra keep position and opacity at an onset', () => {
  const before = paint({ queue: true, progress: 1, turn: 87 });
  const after = paint({ history: true, progress: 0, turn: 88 });
  assert.equal(before.trace.length, 6);
  assert.equal(after.trace.length, 6);
  before.trace.forEach(({ from, to, opacity }, i) => {
    const line = after.trace[i];
    near(line.opacity, opacity);
    for (const k of [0, 1]) {
      near(line.from[k], from[k]);
      near(line.to[k], to[k]);
    }
  });
  assert.deepEqual(paint({ progress: 1, reduced: true }).trace, paint({ progress: 0, reduced: true }).trace);
});

test('a measured release contracts only the corresponding prime ray', () => {
  const levels = new Float64Array(88);
  levels[83] = 1e-5;
  const attack = paint({ levels });
  levels[83] = 1e-7;
  const release = paint({ levels });
  assert.equal(attack.keys.length, 2);
  assert.deepEqual(attack.keys[1], release.keys[1]);
  const length = ({ from, to }) => Math.hypot(from[0] - to[0], from[1] - to[1]);
  assert.ok(length(attack.keys[0]) > length(release.keys[0]));
  assert.notEqual(attack.keys[0].color, release.keys[0].color);
});

test('fractional screen sizes and pixel ratios keep hit targets on the projected points', t => {
  t.after(() => { delete globalThis.devicePixelRatio; });
  for (const [width, height, dpr] of [
    [1281, 721, 1], [331.5, 843.25, 2.625], [843.25, 331.5, 1.25], [513, 513, 4], [300, 12, 2],
  ]) {
    globalThis.devicePixelRatio = dpr;
    const { canvas, marks, transform, geometry } = paint({ width, height, turn: 42 });
    const [sx, xy, yx, sy, cx, cy] = transform;
    near(sx * width, canvas.width);
    near(sy * height, canvas.height);
    near(xy, 0);
    near(yx, 0);
    near(cx, canvas.width / 2);
    near(cy, canvas.height / 2);
    marks.forEach(({ x, y }, i) => {
      near(x, geometry.marks[i].x);
      near(y, geometry.marks[i].y);
    });
  }
});

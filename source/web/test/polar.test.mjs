import assert from 'node:assert/strict';
import test from 'node:test';
import { draw } from '../src/chamber/polar.js';
import { project, scale, opacity } from '../src/chamber/helix.js';

const phi = (1 + Math.sqrt(5)) / 2;
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-9, x + ' != ' + y);

test('one revolution grows by φ and the present turn averages the reference diameter', () => {
  let sum = 0;
  for (let i = 0; i < 10000; i++) {
    const d = (i + 0.5) / 10000 - 0.5;
    sum += scale(d);
    near(scale(d - 1) / scale(d), phi);
    near(opacity(d), opacity(-d));
    assert.ok(opacity(Math.abs(d)) > opacity(1 + Math.abs(d)));
  }
  near(sum / 10000, 1);
  near(opacity(0), 1);
});

test('each full turn preserves angle and divides projected radius by φ', () => {
  for (const travel of [-0.5, 0, 0.31, 0.5]) {
    for (let i = -400; i < 400; i++) {
      const t = i / 88;
      const a = project(t, travel), b = project(t + 1, travel);
      near(a.x, phi * b.x);
      near(a.y, phi * b.y);
      near(Math.hypot(a.x, a.y), scale(t + travel));
    }
  }
});

function paint({ levels = new Float64Array(88), reduced, progress, history, queue } = {}) {
  const lines = [], marks = [];
  const context = {
    setTransform() {}, clearRect() {}, beginPath() {}, fill() {},
    arc(x, y, radius) { marks.push({ x, y, radius }); },
    fillText() { assert.fail('unexpected text'); },
    strokeText() { assert.fail('unexpected text'); },
    moveTo(x, y) { this.from = [x, y]; },
    lineTo(x, y) { this.to = [x, y]; },
    stroke() {
      lines.push({ from: this.from, to: this.to, color: this.strokeStyle, width: this.lineWidth,
        opacity: this.globalAlpha });
    },
  };
  const trace = { count: 6, bins: [1, 0, 2, 3], low: 238,
    power: [0.1, 0, 3, 1e-20], real: [0.3, 0, 1, 0], imag: [0, 0, 0.2, 0] };
  const frame = { p: 89, trace, high: 330,
    voices: [{ prime: 83, rank: 83 }, { prime: 89, rank: 1 }] };
  draw({ getBoundingClientRect: () => ({ width: 800, height: 600 }),
    getContext: () => context }, levels, false, reduced, frame,
    history ? [trace] : [], queue ? [{ frame }, { frame }] : [], progress);
  assert.ok(lines.every(l => l.width <= 1.2));
  return { marks, trace: lines.filter(l => l.width === 0.54),
    keys: lines.filter(l => l.width === 1.15) };
}

test('only the selected primes have dots and each occupied band crosses the same spine', () => {
  const radius = 300 / phi;
  const { marks, keys, trace } = paint();
  assert.equal(marks.length, 2);
  for (const [i, rank] of [83, 1].entries()) {
    const p = project(rank / 88 - 0.5);
    near(marks[i].x, p.x * radius);
    near(marks[i].y, p.y * radius);
    assert.deepEqual(keys[i].to, [marks[i].x, marks[i].y]);
  }
  assert.equal(trace.length, 3);
  for (const [i, bin] of [0, 2, 3].entries()) {
    const p = project((bin + 0.5) / 4 - 0.5);
    const { from, to } = trace[i];
    for (const [x, y] of [from, to]) near(x * p.y - y * p.x, 0);
    const r = Math.hypot(p.x, p.y) * radius;
    assert.ok(Math.hypot(...from) <= r && r <= Math.hypot(...to));
  }
});

test('queued and historical spectra pass through the present with no jump at an onset', () => {
  const before = paint({ queue: true, progress: 1 });
  const after = paint({ history: true, progress: 0 });
  assert.equal(before.trace.length, 6);
  assert.deepEqual(before.trace.slice(0, 3), after.trace.slice(3));
  assert.deepEqual(before.trace.slice(3), after.trace.slice(0, 3));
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
  assert.ok(Math.hypot(...attack.keys[0].from) < Math.hypot(...release.keys[0].from));
  assert.notEqual(attack.keys[0].color, release.keys[0].color);
});

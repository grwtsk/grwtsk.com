import assert from 'node:assert/strict';
import test from 'node:test';
import { draw } from '../src/chamber/polar.js';
import { clock, gap, scale, opacity } from '../src/chamber/helix.js';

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

test('past and future timestamps stay adjacent and wrap at local midnight', () => {
  assert.equal(clock(-0.01), '23:59:59');
  assert.equal(clock(86400), '00:00:00');
  assert.equal(clock(2 * 86400 + 3723.9), '01:02:03');
  near(gap(1, 86399), 2);
  near(gap(86399, 1), -2);
});

function paint({ levels = new Float64Array(88), seconds = 0, reduced, progress, history, queue } = {}) {
  const lines = [], labels = [], spins = [];
  const context = {
    setTransform() {}, clearRect() {}, beginPath() {}, arc() {}, fill() {}, save() {}, restore() {},
    rotate(angle) { spins.push(angle); },
    measureText(text) { return { width: text.length * 7 }; }, fillRect() {},
    fillText(text, x, y) { labels.push({ text, x, y }); },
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
    getContext: () => context }, levels, seconds, false, reduced, frame,
    history ? [trace] : [], queue ? [{ frame }, { frame }] : [], progress);
  assert.ok(lines.every(l => l.width <= 1.2));
  return { labels, spins, trace: lines.filter(l => l.width === 0.54),
    keys: lines.filter(l => l.width === 1.15), hand: lines.find(l => l.width === 1) };
}

test('all occupied spectral bands and exact note labels accompany the 24-hour hand', () => {
  const noon = paint({ seconds: 43200 });
  assert.equal(noon.trace.length, 3);
  for (const text of ['83 · G♯7', '89 · A♯0', '12:00:00', '89 mod 88 = 1', '6 zeros', 'γ 100'])
    assert.ok(noon.labels.some(entry => entry.text === text), text);
  for (let i = 0; i < 24; i++) {
    const { hand } = paint({ seconds: 3600 * i });
    const r = Math.hypot(...hand.to);
    near(hand.to[0] / r, Math.sin(2 * Math.PI * i / 24));
    near(hand.to[1] / r, -Math.cos(2 * Math.PI * i / 24));
  }
  assert.deepEqual(paint({ seconds: 86400 }), paint());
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

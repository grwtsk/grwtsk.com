import assert from 'node:assert/strict';
import test from 'node:test';
import { draw } from '../src/chamber/polar.js';

function paint(levels, seconds = 0, dark = false, reduced = false) {
  const lines = [];
  const context = {
    setTransform() {}, clearRect() {}, beginPath() {}, arc() {}, fill() {},
    moveTo(x, y) { this.from = [x, y]; },
    lineTo(x, y) { this.to = [x, y]; },
    stroke() {
      lines.push({ from: this.from, to: this.to, color: this.strokeStyle,
        length: Math.hypot(this.to[0] - this.from[0], this.to[1] - this.from[1]) });
    },
  };
  draw({ getBoundingClientRect: () => ({ width: 600, height: 900 }),
    getContext: () => context }, levels, seconds, dark, reduced);
  assert.equal(lines.length, 24 + 88 + 1);
  return { hours: lines.slice(0, 24), bars: lines.slice(24, 112), hand: lines.at(-1) };
}

test('the hand goes once around 24 hour marks and each pitch has a fixed clockwise position', () => {
  const quiet = new Float64Array(88);
  const { hours, bars } = paint(quiet);
  for (const [i, { to }] of hours.entries()) {
    const { hand, bars: same } = paint(quiet, 3600 * i);
    assert.deepEqual(same, bars);
    assert.ok(Math.abs(to[0] * hand.to[1] - to[1] * hand.to[0]) < 1e-7);
    assert.ok(to[0] * hand.to[0] + to[1] * hand.to[1] > 0);
  }
  for (const [key, { from }] of bars.entries()) {
    const angle = 2 * Math.PI * key / 88;
    const radius = Math.hypot(...from);
    assert.ok(Math.abs(from[0] / radius - Math.sin(angle)) < 1e-10);
    assert.ok(Math.abs(from[1] / radius + Math.cos(angle)) < 1e-10);
  }
});

test('one fading key changes only its own color and length, even when every other key is quiet', () => {
  const chord = new Float64Array(88);
  for (const dark of [false, true]) {
    const off = paint(chord, 0, dark);
    chord[87] = 1e-5;
    const attack = paint(chord, 0, dark);
    const still = paint(chord, 0, dark, true);
    chord[87] = 1e-7;
    const tail = paint(chord, 0, dark);
    assert.deepEqual(attack.bars.slice(0, 87), off.bars.slice(0, 87));
    assert.ok(attack.bars[87].length > tail.bars[87].length);
    assert.ok(tail.bars[87].length > off.bars[87].length);
    assert.notEqual(attack.bars[87].color, tail.bars[87].color);
    assert.equal(still.bars[87].color, attack.bars[87].color);
    assert.ok(Math.abs(still.bars[87].length - still.bars[0].length) < 1e-9);
    chord[87] = 0;
  }
});

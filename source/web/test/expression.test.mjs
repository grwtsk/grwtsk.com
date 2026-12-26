import assert from 'node:assert/strict';
import test from 'node:test';
import { createFrame, spectrum } from '../src/chamber/primitive.js';
import { expression } from '../src/chamber/expression.js';

function render(values) {
  const scan = createFrame(spectrum({ z: Float64Array.from(values), high: 700 }), [11,13], 11, 13, 0.36);
  let step;
  do step = scan.next(); while (!step.done);
  return step.value;
}

test('an exact key has no off-key residual, a half-step offset and pitches above C8 do', () => {
  const key = render([440 / 17]).phrasing;
  assert.ok(Math.abs(key.timing) < 1e-12);
  const between = render([440 * 2 ** (0.5 / 12) / 17]).phrasing;
  const above = render([440 / 17, 300, 502]).phrasing;
  assert.ok(Math.abs(between.timing) > 0.01 && Math.abs(above.timing) > 0.01);
  assert.notDeepEqual(above.cents, between.cents);
  assert.notEqual(above.tempo, key.tempo);
});

test('moving spectral energy through a gap bends the tempo and tuning', () => {
  const early = expression([1,0,0,0], 0, 0, 0, 0);
  const late = expression([0,0,0,1], 0, 0, 0, 0);
  assert.ok(early.tempo < late.tempo);
  assert.notDeepEqual(early.cents, late.cents);
  assert.equal(late.cents.at(-1), 0);
});

test('a mode beyond 109 still changes the timing, tempo, bend and contribution', () => {
  const a = Array.from({ length: 144 }, (_, i) => 14 + 2 * i);
  const b = a.slice();
  b[139] += 1;
  const left = render(a), right = render(b);
  assert.equal(left.modes, 144);
  assert.notEqual(left.phrasing.timing, right.phrasing.timing);
  assert.notEqual(left.phrasing.tempo, right.phrasing.tempo);
  assert.notDeepEqual(left.phrasing.cents, right.phrasing.cents);
  assert.notEqual(left.field.tones[139], right.field.tones[139]);
});

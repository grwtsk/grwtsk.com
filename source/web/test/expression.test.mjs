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

test('in-range fractions change the chord without adding to the out-of-range controls', () => {
  const key = render([440 / 17]);
  const half = 440 * 2 ** (0.5 / 12) / 17;
  const between = render([half]);
  assert.equal(between.voices[0].frequency, 17 * half);
  assert.deepEqual(key.phrasing, { timing: 0, tempo: 0, cents: [0,0,0,0,0] });
  assert.deepEqual(key.phrasing, between.phrasing);
  const above = render([440 / 17, 300, 502]);
  const chord = render([440 / 17, half, 300, 502]);
  assert.equal(above.outsideCount, 2);
  assert.deepEqual(chord.phrasing, above.phrasing);
  assert.deepEqual(chord.pcm, above.pcm);
  assert.ok(Math.abs(above.phrasing.timing) > 0.01);
  assert.notDeepEqual(above.phrasing.cents, between.phrasing.cents);
  assert.notEqual(above.phrasing.tempo, key.phrasing.tempo);
  const below = render([1, 440 / 17]);
  assert.equal(below.outsideCount, 1);
  assert.equal(below.voices[0].rank, 1);
  assert.notDeepEqual(below.phrasing, key.phrasing);
});

test('moving spectral energy through a gap bends the tempo and tuning', () => {
  const early = expression([1,0,0,0], 0, 0, 0);
  const late = expression([0,0,0,1], 0, 0, 0);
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

import assert from 'node:assert/strict';
import test from 'node:test';
import { createFrame, spectrum } from '../src/chamber/primitive.js';
import { expression } from '../src/chamber/expression.js';

function render(values) {
  const selected = [2, 11, 13, 41, 43].map(prime => ({ prime, score: 1 }));
  const scan = createFrame(spectrum({ z: Float64Array.from(values), high: 700 }), 11, 13, 0.36, selected);
  let step;
  do step = scan.next(); while (!step.done);
  return step.value;
}

test('in-range fractions modulate the detected chord without adding keys or shared bends', () => {
  const pitch = 27.5 * 2 ** (41 / 12);
  const key = render([pitch / 17]);
  const half = pitch * 2 ** (0.5 / 12) / 17;
  const between = render([half]);
  assert.deepEqual(between.voices.map(v => v.rank), [2, 11, 13, 41, 43]);
  assert.deepEqual(between.voices.map(v => v.frequency), key.voices.map(v => v.frequency));
  assert.notDeepEqual(between.voices.map(v => v.level), key.voices.map(v => v.level));
  assert.deepEqual(key.phrasing, { timing: 0, tempo: 0, cents: [0,0,0,0,0] });
  assert.deepEqual(key.phrasing, between.phrasing);
  const above = render([pitch / 17, 300, 502]);
  const chord = render([pitch / 17, half, 300, 502]);
  assert.equal(above.outsideCount, 2);
  assert.deepEqual(chord.phrasing, above.phrasing);
  assert.deepEqual(chord.pcm, above.pcm);
  assert.ok(Math.abs(above.phrasing.timing) > 0.01);
  assert.notDeepEqual(above.phrasing.cents, between.phrasing.cents);
  assert.notEqual(above.phrasing.tempo, key.phrasing.tempo);
  const below = render([1, pitch / 17]);
  assert.equal(below.outsideCount, 1);
  assert.equal(below.voices[0].rank, 2);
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
  assert.notDeepEqual(left.trace.power, right.trace.power);
  assert.notDeepEqual(left.voices.map(v => v.level), right.voices.map(v => v.level));
});

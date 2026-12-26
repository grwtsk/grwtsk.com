import assert from 'node:assert/strict';
import test from 'node:test';
import { convolve, createConvolver } from '../src/chamber/convolution.js';
import { strikes } from '../src/chamber/piano.js';
import { hertz } from '../src/chamber/voices.js';

const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-10, x + ' != ' + y);
const signal = fn => Float64Array.from({ length: 88 }, (_, i) => fn(i));

test('the pitch convolver matches a direct circular sum across all 88 keys', () => {
  const a = signal(i => Math.sin(0.17 * i));
  const b = signal(i => Math.cos(0.44 * i) / 88);
  const result = convolve(a, b);
  for (let i = 0; i < 88; i++) {
    near(result[i], a.reduce((sum, x, j) => sum + x * b[(88 + i - j) % 88], 0));
  }
});

test('the pitches immediately above C8 and below A0 wrap in both directions', () => {
  for (let key = 0; key < 88; key++) {
    for (const turns of [-2, -1, 1, 2, 3]) {
      const c = createConvolver();
      c.add(hertz(21 + key + 88 * turns), 1, 0);
      const frame = c.finish([]);
      assert.equal(frame.wrapped.length, 1);
      const [note] = strikes(frame, 1);
      near(note.rate * hertz(note.root), hertz(21 + key));
    }
  }
  const c = createConvolver();
  c.add(hertz(108.5), 1, 0);
  const frame = c.finish([]);
  assert.deepEqual(frame.wrapped.map(v => v.rank), [0, 87]);
  for (const v of frame.wrapped) near(v.contribution ** 2, 0.5);
});

test('a live chord shifts the response across the seam and phase modulates actual sample rates', () => {
  const notes = [];
  for (const sign of [1, -1]) {
    const c = createConvolver();
    c.add(hertz(20), 2, sign);
    const frame = c.finish([{ rank: 0, frequency: hertz(22), contribution: 1 }]);
    assert.deepEqual(frame.wrapped.map(v => v.rank), [0, 87]);
    near(frame.wrapped[0].contribution ** 2, 1);
    near(frame.wrapped[1].contribution ** 2, 3);
    const [dry, low, high] = strikes(frame, 0.5);
    near(dry.level, 0.6);
    near(low.level + high.level, 0.2);
    near(dry.rate * hertz(dry.root), hertz(22));
    assert.equal(Math.sign(low.rate - 1), sign);
    notes.push(low.rate);
  }
  near(notes[0] * notes[1], 1);
});

test('coincident outside ranks preserve their power even when opposite phases cancel', () => {
  const c = createConvolver();
  c.add(hertz(109), 3, 1);
  c.add(hertz(109), 4, -1);
  const [v] = c.finish([]).wrapped;
  assert.equal(v.contribution, 5);
  assert.equal(v.cents, 0);
  assert.equal(v.level, 0.8);
});

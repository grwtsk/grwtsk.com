import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkpoints } from '../src/chamber/score/apertures.js';
import { createTrace, traceBands } from '../src/chamber/trace.js';

test('coincident ranks add power separately while phase components can cancel', () => {
  const trace = createTrace(100, 400);
  trace.add(100, 2, 1, 0);
  trace.add(100, 2, -1, 0);
  trace.add(100, 0, 0, -1);
  trace.add(200, 3, 0.6, -0.8);
  trace.add(400 - 1e-10, 4, 0, 1);
  const { count, low, high, bins, power, real, imag } = trace.finish();
  assert.deepEqual([low, high, count], [100, 400, 5]);
  assert.ok(bins instanceof Uint32Array);
  assert.equal(bins.length, 2048);
  assert.ok([power, real, imag].every(a => a instanceof Float64Array && a.length === bins.length));
  assert.deepEqual([bins[0], power[0], real[0], imag[0]], [3, 8, 0, 0]);
  // 200 Hz lies on the geometric midpoint and opens the second half.
  assert.deepEqual([bins[1024], power[1024]], [1, 9]);
  assert.ok(Math.abs(real[1024] - 1.8) < 1e-12);
  assert.ok(Math.abs(imag[1024] + 2.4) < 1e-12);
  assert.deepEqual([bins.at(-1), power.at(-1), real.at(-1), imag.at(-1)], [1, 16, 0, 4]);
  assert.equal(bins.reduce((a, b) => a + b), count);
  assert.equal(power.reduce((a, b) => a + b), 33);
});

test('the aperture is half open and frequencies arrive in ascending order', () => {
  assert.throws(() => createTrace(0, 100), RangeError);
  assert.throws(() => createTrace(100, 100), RangeError);
  const trace = createTrace(10, 20);
  trace.add(12, 1, 1, 0);
  for (const invalid of [0, 11, 20, Infinity, NaN])
    assert.throws(() => trace.add(invalid, 1, 1, 0), RangeError);
  assert.equal(trace.finish().count, 1);
});

test('all six million packed ranks land in their independent logarithmic bins', () => {
  const [height, total] = checkpoints[0];
  const high = 17 * height;
  const expected = new Uint32Array(traceBands);
  let cumulative = 0, low, scale, trace, previous, duplicates = 0;
  for (let i = 0; i < 6; i++) {
    const bytes = readFileSync(new URL('../public/spectrum/freq-0' + i + '.bin', import.meta.url));
    for (let j = 0; j < bytes.length; j += 3) {
      cumulative += bytes.readUIntLE(j, 3);
      // Match the six-bit replay precision, retaining coalesced ranks.
      const frequency = 17 * Math.round(cumulative / 2 ** 13) / 64;
      if (!trace) {
        low = frequency;
        scale = traceBands / Math.log(high / low);
        trace = createTrace(low, high);
      }
      if (frequency === previous) duplicates++;
      previous = frequency;
      expected[Math.floor(Math.log(frequency / low) * scale)]++;
      trace.add(frequency, 0.5, 0, -1);
    }
  }
  const { bins, power, imag, count } = trace.finish();
  assert.ok(duplicates > 0);
  assert.equal(count, total);
  assert.deepEqual(bins, expected);
  assert.equal(power.reduce((a, b) => a + b), total / 4);
  assert.equal(imag.reduce((a, b) => a + b), -total / 2);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { createSum, sampleRate } from '../src/chamber/additive.js';

function compare(pcm, duration, tones) {
  assert.equal(sampleRate, 16_000);
  assert.equal(pcm.length, Math.round(sampleRate * duration));
  const direct = new Float64Array(pcm.length);
  for (const [hz, re, im] of tones) {
    for (let i = 0; i < direct.length; i++) {
      const phase = (2 * Math.PI * hz * i) / sampleRate;
      direct[i] += re * Math.cos(phase) - im * Math.sin(phase);
    }
  }
  let peak = 0;
  for (let i = 0; i < direct.length; i++) {
    const t = i / sampleRate;
    const release = Math.min(1, (direct.length - 1 - i) / 800);
    direct[i] *= (1 - Math.exp(-25 * t)) * Math.exp((-3.6 * t) / duration) * release;
    peak = Math.max(peak, Math.abs(direct[i]));
  }
  assert.ok(peak > 0);
  let error = 0;
  for (let i = 0; i < direct.length; i++) {
    error = Math.max(error, Math.abs(pcm[i] - (0.32 * direct[i]) / peak));
  }
  assert.ok(error < 1e-7, 'largest absolute PCM error ' + error);
  assert.equal(Math.abs(pcm[0]), 0);
  assert.equal(Math.abs(pcm.at(-1)), 0);
}

test('nonuniform synthesis agrees with every sample of the direct phase sum', () => {
  const tones = Array.from({ length: 513 }, (_, k) => [
    240.287 + 4159.7 * (k / 512) ** 1.5, Math.cos(11 * k), Math.sin(11 * k),
  ]);
  // Exactly a quarter of the FFT, including the least oversampled output.
  const duration = 4096 / sampleRate;
  const sum = createSum(duration);
  for (const [hz, re, im] of tones) sum.add(hz, re, im);
  compare(sum.finish(), duration, tones);
});

test('two opposite phasors inside one bin retain their distinct pitches throughout a long gap', () => {
  const tones = [
    [4000.001, 0.8, -0.6],
    [4000.002, -0.8, 0.6],
  ];
  const sum = createSum(10.44);
  for (const [hz, re, im] of tones) sum.add(hz, re, im);
  compare(sum.finish(), 10.44, tones);
});

test('six million occurrences all contribute, including repeated pitches and the final rank', () => {
  const sum = createSum(0.18);
  const count = 5_999_998;
  sum.add(240.875, 1, -1);
  for (let i = 0; i < count; i++) sum.add(677.23, 1 / count, 0);
  sum.add(4400, 0, 1);
  compare(sum.finish(), 0.18, [[240.875, 1, -1], [677.23, 1, 0], [4400, 0, 1]]);
});

test('exact cancellation remains silent across the gain stage', () => {
  const sum = createSum(0.18);
  sum.add(653.721, 1, 0.5);
  sum.add(653.721, -1, -0.5);
  assert.ok(sum.finish().every((x) => x === 0));
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createFrame, sampleRate, synth } from '../src/chamber/primitive.js';
import { checkpoints } from '../src/chamber/score/apertures.js';
import { finishAt, span, samplePrefix } from '../src/chamber/score/predictor.js';
import { sweep } from '../src/chamber/score/sweep.js';

const tau = 2 * Math.PI;
const bank = new Float64Array(checkpoints[0][1]);
let n = 0, cumulative = 0;
for (let k = 0; k < 6; k++) {
  const data = readFileSync(new URL('../public/spectrum/freq-0' + k + '.bin', import.meta.url));
  for (let j = 0; j < data.length; j += 3) {
    cumulative += data.readUIntLE(j, 3);
    bank[n++] = cumulative / 2 ** 19;
  }
}

function block([high, count], points) {
  const z = bank.subarray(0, count);
  return { high, z, sample: samplePrefix(z, high), points };
}

test('the 109-mode aperture exactly represents the detector at both endpoints', () => {
  const source = block(checkpoints.find(([, count]) => count === 109), [2, 3]);
  const frame = createFrame(source, 2, 3);
  assert.equal(frame.modes.length, 109);
  frame.modes.forEach(({ rank, g, hz }, k) => {
    assert.equal(rank, k);
    assert.equal(hz, 17 * source.z[k]);
    assert.equal(g, source.z[k]);
  });
  const scores = sweep(source.z, 2, 2, source.high).next().value;
  const area = 0.15 * (1.19 * 1.555 + 0.845 * 1.935);
  for (const t of [0, 1]) {
    const sum = frame.modes.reduce((s, m) => s + m.w * Math.cos(m.phase + t * m.delta), 0);
    const value = (sum * tau * Math.sqrt(2 + t)) / (source.high * area * Math.log(2 + t));
    assert.ok(Math.abs(value - scores[t]) < 1e-12);
  }
});

test('every aperture gives distinct ranks from first to last, bounded in pitch and radius', () => {
  assert.equal(n, 6_000_000);
  for (const entry of checkpoints) {
    const { modes } = createFrame(block(entry, [finishAt]), finishAt);
    assert.equal(modes.length, Math.min(109, entry[1]));
    assert.equal(modes[0].rank, 0);
    assert.equal(modes.at(-1).rank, entry[1] - 1);
    for (const [i, mode] of modes.entries()) {
      assert.equal(mode.g, bank[mode.rank]);
      assert.ok(mode.w > 0 && mode.w <= 1);
      assert.ok(mode.hz > 0 && mode.hz <= 4400 && mode.hz < sampleRate / 2);
      assert.ok(mode.radius > 0 && mode.radius < 1);
      assert.equal(mode.delta, 0);
      if (i) {
        assert.ok(mode.rank > modes[i - 1].rank);
        assert.ok(mode.hz > modes[i - 1].hz);
        assert.ok(mode.radius > modes[i - 1].radius);
      }
    }
  }
});

test('a rounded endpoint has zero mass and coincident interior ranks remain distinct', () => {
  const z = Float64Array.of(14, 14, 21, 25, 25);
  const { modes } = createFrame({ sample: samplePrefix(z, 25), high: 25, points: [2] }, 2);
  assert.deepEqual(modes.map((m) => m.rank), [0, 1, 2]);
  assert.equal(modes[0].phase, modes[1].phase);
});

test('the rim keeps both ends of long gaps visible with no duplicate angular positions', () => {
  for (const [a, b] of [[2, 3], [492113, 492227], [finishAt - 6, finishAt]]) {
    const points = Array.from({ length: 500 }, (_, i) => a - 180 + i);
    const frame = createFrame(block(checkpoints.at(-1), points), a, b);
    assert.ok(frame.points.includes(a) && frame.points.includes(b));
    assert.ok(frame.points[0] >= 2 && frame.points.at(-1) <= finishAt);
    assert.equal(new Set(frame.points.map((p) => p % span)).size, frame.points.length);
  }
});

test('the sample recurrence agrees with the direct sum and fades without clipping', () => {
  const frame = createFrame(block(checkpoints[0], [492113, 492227]), 492113, 492227);
  for (const duration of [0.18, 10.44]) {
    const pcm = synth(frame, duration);
    assert.equal(pcm.length, Math.round(16000 * duration));
    assert.equal(Math.abs(pcm[0]), 0);
    assert.equal(Math.abs(pcm.at(-1)), 0);
    const peak = pcm.reduce((x, y) => Math.max(x, Math.abs(y)), 0);
    assert.ok(peak > 0.31 && peak <= 0.32);
    const raw = (i) => {
      const t = i / sampleRate;
      let sum = 0;
      for (const { g, w, hz, phase } of frame.modes) {
        const gain = (17 * w * (1 + Math.cos(phase))) / (g * hz);
        sum += gain * Math.cos(phase + tau * hz * t);
      }
      return sum * (1 - Math.exp(-25 * t)) * Math.exp((-3.6 * t) / duration)
        * Math.min(1, (pcm.length - 1 - i) / 800);
    };
    const at = pcm.findIndex((x) => Math.abs(x) === peak);
    const normalize = pcm[at] / raw(at);
    for (let i = 0; i < pcm.length; i += 127) {
      assert.ok(Math.abs(pcm[i] - normalize * raw(i)) < 1e-6);
    }
    assert.deepEqual(synth(frame, duration), pcm);
  }
});

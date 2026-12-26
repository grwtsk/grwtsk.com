import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createFrame, spectrum } from '../src/chamber/primitive.js';
import { createFrames } from '../src/chamber/frames.js';
import { sampleRate } from '../src/chamber/additive.js';
import { checkpoints } from '../src/chamber/score/apertures.js';
import { packWindow, unpackWindow } from '../src/chamber/score/ordinate-memory.js';
import { finishAt, span, predict } from '../src/chamber/score/predictor.js';
import { durationForGap } from '../src/chamber/score/transport.js';
import { apertureWeight, sweep } from '../src/chamber/score/sweep.js';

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

function complete(scan) {
  let step;
  do step = scan.next(); while (!step.done);
  return step.value;
}

function render(window, p, next, points = [p, next]) {
  return complete(createFrame(window, points, p, next, p === next ? 0 : durationForGap(next - p)));
}

// Evaluate a few PCM samples directly, outside the fast Fourier algorithm.
// Verify every rank independently, either as a voice or in the control sum.
function checkSound(window, frame) {
  const { high, z, count } = window;
  const { p, next, pcm } = frame;
  const duration = durationForGap(next - p);
  const first = 17 * z[0];
  const power = high * 17 <= 4400 ? 1 : Math.log(4400 / first) / Math.log(high / z[0]);
  assert.equal(pcm.length, Math.round(sampleRate * duration));
  assert.equal(Math.abs(pcm[0]), 0);
  assert.equal(Math.abs(pcm.at(-1)), 0);
  const peak = pcm.reduce((x, y) => Math.max(x, Math.abs(y)), 0);
  assert.ok(frame.outsideCount ? peak > 0.31 && peak <= 0.32 : peak === 0);
  const indices = [pcm.findIndex((x) => Math.abs(x) === peak), 337, 1921, pcm.length - 301];
  const sums = new Float64Array(indices.length);
  const partials = [];
  for (let i = 0; i < count; i++) {
    const g = z[i], w = apertureWeight(g, high);
    const phase = g * Math.log(p) + Math.PI;
    const hz = first * (g / z[0]) ** power;
    const gain = (17 * w * (1 + Math.cos(phase))) / (g * hz);
    if (17 * g >= 27.5 && 17 * g <= 440 * 2 ** (39 / 12)) {
      partials.push({ gain, rank: i, frequency: 17 * g });
      continue;
    }
    for (let j = 0; j < sums.length; j++)
      sums[j] += gain * Math.cos(phase + tau * hz * indices[j] / sampleRate);
  }
  assert.equal(frame.voices.length, partials.length);
  assert.equal(frame.outsideCount, count - partials.length);
  const maximum = Math.max(...partials.map(v => v.gain));
  for (const [i, { gain, rank, frequency }] of partials.entries()) {
    const voice = frame.voices[i];
    assert.equal(voice.rank, rank);
    assert.equal(voice.frequency, frequency);
    assert.ok(Math.abs(voice.contribution - gain) < 1e-12);
    assert.ok(Math.abs(voice.velocity - gain / maximum) < 1e-10);
    assert.ok(Math.abs(voice.rate * 440 * 2 ** ((voice.root - 69) / 12) - frequency) < 1e-8);
  }
  if (!frame.outsideCount) {
    assert.deepEqual(frame.phrasing, { tempo: 0, timing: 0, cents: [0,0,0,0,0] });
    return;
  }
  const raw = sums.map((sum, j) => {
    const t = indices[j] / sampleRate;
    return sum * (1 - Math.exp(-25 * t)) * Math.exp(-3.6 * t / duration)
      * Math.min(1, (pcm.length - 1 - indices[j]) / 800);
  });
  const normalize = pcm[indices[0]] / raw[0];
  assert.ok(normalize > 0);
  for (let j = 1; j < raw.length; j++)
    assert.ok(Math.abs(pcm[indices[j]] - normalize * raw[j]) < 1e-6);
}

test('every checkpoint presents the full input prefix', () => {
  assert.equal(n, 6_000_000);
  for (const [high, count] of checkpoints) {
    const window = spectrum({ high, z: bank.subarray(0, count) });
    assert.equal(window.count, count);
    assert.equal(window.hz.length, count);
  }
});

test('the opening aperture reproduces both detector endpoints and direct PCM', () => {
  const block = complete(predict(bank, 2));
  const window = spectrum(unpackWindow(block.memory));
  const frame = render(window, 2, 3, block.points);
  assert.ok(block.count > 1000);
  assert.equal(frame.modes, block.count);
  assert.equal(frame.field.count, block.count);
  const { paths } = frame.field;
  const scores = complete(sweep(window.z, 2, 2, window.high, block.bits));
  const area = 0.15 * (1.19 * 1.555 + 0.845 * 1.935);
  for (const t of [0, 1]) {
    let sum = 0;
    for (let k = 0; k < block.count; k++) {
      const i = 4 * k;
      assert.ok(Math.abs(paths[i] - (0.065 + 0.825 * window.hz[k] / window.top)) < 1e-7);
      sum += paths[i + 3] * Math.cos(paths[i + 1] + t * paths[i + 2]);
    }
    const value = sum * tau * Math.sqrt(2 + t) / (window.high * area * Math.log(2 + t));
    assert.ok(Math.abs(value - scores[t]) < 1e-6);
  }
  checkSound(window, frame);
});

test('all six million replayed ranks reach the image and the sound', () => {
  const window = spectrum(unpackWindow(packWindow(bank, 0, 6)));
  const frame = render(window, 719893, 719903);
  assert.equal(frame.modes, 6_000_000);
  assert.ok(Math.abs(frame.phrasing.tempo) < 0.99, 'wide-window tempo must retain headroom');
  assert.ok(frame.phrasing.cents.some(value => Math.abs(value) > 1));
  assert.equal(frame.field.tones.length, frame.field.pixels.length);
  assert.equal(frame.field.count, frame.modes);
  assert.equal(frame.field.size.reduce((sum, n) => sum + n, 0), frame.modes);
  assert.ok(window.hz.every((hz, i) => hz > 0 && hz <= 4400 && (!i || hz >= window.hz[i - 1])));
  assert.ok(window.hz.some((hz, i) => i && hz === window.hz[i - 1]));
  checkSound(window, frame);
});

test('a rounded endpoint has zero mass and coincident interior ranks remain distinct', () => {
  const window = spectrum({ z: Float64Array.of(14, 14, 21, 25, 25), high: 25 });
  const frame = render(window, 2, 3);
  assert.equal(frame.modes, 3);
  assert.deepEqual(Array.from(window.hz), [238, 238, 357]);
  assert.equal(frame.field.count, 3);
  checkSound(window, frame);
});

test('changing one interior ordinate changes both the raster and the PCM', () => {
  const [high, count] = checkpoints[40];
  const z = bank.slice(0, count);
  const a = render(spectrum({ z, high }), 5, 7);
  z[1737] = (z[1736] + z[1737]) / 2;
  const b = render(spectrum({ z, high }), 5, 7);
  assert.notDeepEqual(a.field.pixels, b.field.pixels);
  assert.notDeepEqual(a.pcm, b.pcm);
});

test('the rim keeps both ends of long gaps visible, and the final crossing is silent', () => {
  for (const [a, b] of [[2, 3], [492113, 492227], [finishAt - 6, finishAt], [finishAt, finishAt]]) {
    const points = Array.from({ length: 500 }, (_, i) => a - 180 + i);
    const window = spectrum(unpackWindow(packWindow(bank, 69, 19)));
    const frame = render(window, a, b, points);
    assert.ok(frame.points.includes(a) && frame.points.includes(b));
    assert.ok(frame.points[0] >= 2 && frame.points.at(-1) <= finishAt);
    assert.equal(new Set(frame.points.map((p) => p % span)).size, frame.points.length);
    if (a === b) {
      assert.equal(frame.pcm, undefined);
      assert.deepEqual(frame.voices, []);
    } else checkSound(window, frame);
  }
});

test('a missing frame worker preserves the exact window and pause cache', async (t) => {
  const worker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  globalThis.Worker = class { constructor() { throw new Error('No worker available'); } };
  t.after(() => {
    if (worker) Object.defineProperty(globalThis, 'Worker', worker);
    else delete globalThis.Worker;
  });
  const { promise, resolve, reject } = Promise.withResolvers();
  const frames = createFrames({ ready: resolve, onError: reject });
  t.after(frames.dispose);
  const block = complete(predict(bank, 2));
  const request = () => frames.at(block, 2, 3, durationForGap(1));
  assert.equal(request(), null);
  await promise;
  const frame = request();
  assert.equal(request(), frame);
  assert.deepEqual(frame, render(spectrum(unpackWindow(block.memory)), 2, 3, block.points));
});

test('a truncated worker frame cannot pass as the selected aperture', (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  let answer;
  globalThis.Worker = class {
    postMessage({ id, p, next, duration }) {
      answer = (modes) => this.onmessage({ data: {
        id,
        frame: { p, next, high: block.high, modes, field: { count: modes },
          pcm: new Float32Array(Math.round(duration * sampleRate)) },
      } });
    }
    terminate() {}
  };
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'Worker', original);
    else delete globalThis.Worker;
  });
  const block = { high: 1000, count: 666, modes: 666, points: [2, 3] };
  const errors = [];
  const frames = createFrames({
    ready() { assert.fail('partial or stale frame received'); },
    onError(error) { errors.push(error.message); },
  });
  t.after(frames.dispose);
  frames.at(block, 2, 3, durationForGap(1));
  answer(block.modes - 1);
  answer(block.modes);
  assert.deepEqual(errors, ['Invalid spectral frame']);
});

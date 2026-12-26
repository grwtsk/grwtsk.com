import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createFrame, spectrum } from '../src/chamber/primitive.js';
import { createFrames } from '../src/chamber/frames.js';
import { primeSet } from '../src/chamber/convolution.js';
import { strikes } from '../src/chamber/piano.js';
import { sampleRate } from '../src/chamber/additive.js';
import { checkpoints } from '../src/chamber/score/apertures.js';
import { packWindow, unpackWindow } from '../src/chamber/score/ordinate-memory.js';
import { finishAt, predict } from '../src/chamber/score/predictor.js';
import { durationForGap } from '../src/chamber/score/transport.js';
import { apertureWeight } from '../src/chamber/score/sweep.js';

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

function render(window, p, next, selected = [{ prime: p, score: 1 }]) {
  const duration = p === next ? 0 : durationForGap(next - p);
  return complete(createFrame(window, p, next, duration, selected));
}

// Compare full trace moments and a few control samples with direct sums.
// The trace includes every occurrence. Only outside modes enter the PCM.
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
  let outside = 0, totalPower = 0, amplitude = 0, real = 0, imag = 0;
  for (let i = 0; i < count; i++) {
    const g = z[i], w = apertureWeight(g, high);
    const phase = g * Math.log(p) + Math.PI;
    const hz = first * (g / z[0]) ** power;
    const gain = (17 * w * (1 + Math.cos(phase))) / (g * hz);
    amplitude += gain;
    totalPower += gain * gain;
    real += gain * Math.cos(phase);
    imag += gain * Math.sin(phase);
    if (17 * g >= 27.5 && 17 * g <= 440 * 2 ** (39 / 12)) continue;
    outside++;
    for (let j = 0; j < sums.length; j++)
      sums[j] += gain * Math.cos(phase + tau * hz * indices[j] / sampleRate);
  }
  const sum = values => values.reduce((a, b) => a + b, 0);
  const { trace } = frame;
  assert.equal(trace.low, first);
  assert.equal(trace.high, 17 * high);
  assert.equal(trace.count, count);
  assert.equal(sum(trace.bins), count);
  assert.ok(Math.abs(sum(trace.power) - totalPower) <= 1e-8 * totalPower);
  assert.ok(Math.abs(sum(trace.real) - real) <= 1e-8 * amplitude);
  assert.ok(Math.abs(sum(trace.imag) - imag) <= 1e-8 * amplitude);
  assert.equal(frame.outsideCount, outside);
  assert.ok(frame.voices.reduce((sum, v) => sum + v.level, 0) <= 0.8 + 1e-12);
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

test('only spectral crossings play, including through a residue seam and block overlap', () => {
  const block = complete(predict(bank, 2));
  const window = spectrum(unpackWindow(block.memory));
  assert.ok(block.count > 1000);
  for (const p of [2, 89, 251]) {
    const next = block.points.find(q => q > p);
    const selected = primeSet(block, p);
    const frame = render(window, p, next, selected);
    assert.equal(frame.modes, block.count);
    // Independent verification after detection. No prime table enters the scan.
    const expected = [];
    for (let q = Math.max(2, p - 44); q < p + 44; q++) {
      let d = 2;
      while (d * d <= q && q % d !== 0) d++;
      if (d * d > q) expected.push(q);
    }
    assert.deepEqual(frame.voices.map(v => v.prime), expected);
    const notes = strikes(frame, durationForGap(next - p));
    assert.deepEqual(notes.map(v => v.prime), expected);
    const maximum = Math.max(...frame.voices.map(v => v.contribution));
    for (const [i, prime] of expected.entries()) {
      const voice = frame.voices[i];
      const key = prime % 88;
      assert.equal(voice.score, block.scores[prime - block.first]);
      assert.ok(voice.score > 2 / 3);
      assert.equal(voice.rank, key);
      assert.equal(notes[i].rank, key);
      assert.equal(voice.frequency, 440 * 2 ** ((21 + key - 69) / 12));
      assert.equal(voice.velocity, voice.contribution / maximum);
      const sounding = 440 * 2 ** ((notes[i].root - 69) / 12) * notes[i].rate;
      const cents = 1200 * Math.log2(sounding / voice.frequency);
      assert.ok(Math.abs(cents - frame.phrasing.cents[0]) < 1e-8);
    }
    checkSound(window, frame);
  }
});

test('all six million replayed ranks reach the image and the sound', () => {
  const window = spectrum(unpackWindow(packWindow(bank, 0, 6)));
  const frame = render(window, 719893, 719903);
  assert.equal(frame.modes, 6_000_000);
  assert.ok(Math.abs(frame.phrasing.tempo) < 0.99, 'wide-window tempo must retain headroom');
  assert.ok(frame.phrasing.cents.some(value => Math.abs(value) > 1));
  assert.deepEqual(frame.voices.map(v => v.prime), [719893]);
  assert.equal(frame.outsideCount, frame.modes - 105);
  assert.ok(window.hz.every((hz, i) => hz > 0 && hz <= 4400 && (!i || hz >= window.hz[i - 1])));
  assert.ok(window.hz.some((hz, i) => i && hz === window.hz[i - 1]));
  checkSound(window, frame);
});

test('a rounded endpoint has zero mass and coincident interior ranks remain distinct', () => {
  const window = spectrum({ z: Float64Array.of(14, 14, 21, 25, 25), high: 25 });
  const frame = render(window, 2, 3);
  assert.equal(frame.modes, 3);
  assert.deepEqual(Array.from(window.hz), [238, 238, 357]);
  assert.equal(frame.voices.length, 1);
  assert.equal(frame.trace.bins[0], 2);
  checkSound(window, frame);
});

test('one late ordinate alters the trace, strike dynamics and timing signal without adding keys', () => {
  const [high, count] = checkpoints[40];
  const z = bank.slice(0, count);
  const selected = [5, 7, 37].map(prime => ({ prime, score: 1 }));
  const a = render(spectrum({ z, high }), 5, 7, selected);
  z[1737] = (z[1736] + z[1737]) / 2;
  const b = render(spectrum({ z, high }), 5, 7, selected);
  assert.deepEqual(a.voices.map(v => v.rank), b.voices.map(v => v.rank));
  assert.notDeepEqual(a.voices.map(v => v.level), b.voices.map(v => v.level));
  assert.notDeepEqual(a.trace.power, b.trace.power);
  assert.notDeepEqual(a.pcm, b.pcm);
});

test('long gaps keep the whole spectrum, and the final crossing is silent', () => {
  for (const [a, b] of [[2, 3], [492113, 492227], [finishAt - 6, finishAt], [finishAt, finishAt]]) {
    const window = spectrum(unpackWindow(packWindow(bank, 69, 19)));
    const frame = render(window, a, b);
    if (a === b) {
      assert.equal(frame.pcm, undefined);
      assert.deepEqual(frame.voices, []);
      assert.deepEqual(strikes(frame, 0), []);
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
  assert.deepEqual(frame, render(spectrum(unpackWindow(block.memory)), 2, 3, primeSet(block, 2)));
});

test('a worker cannot substitute a partial spectrum or a different set of notes', (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  let answer;
  globalThis.Worker = class {
    postMessage({ id }) {
      answer = frame => this.onmessage({ data: { id, frame } });
    }
    terminate() {}
  };
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'Worker', original);
    else delete globalThis.Worker;
  });
  const block = complete(predict(bank, 2));
  const full = render(spectrum(unpackWindow(block.memory)), 2, 3, primeSet(block, 2));
  const errors = [];
  const frames = createFrames({
    ready() { assert.fail('partial or stale frame received'); },
    onError(error) { errors.push(error.message); },
  });
  t.after(frames.dispose);
  const bins = full.trace.bins.slice();
  bins[0]--;
  const [first, ...rest] = full.voices;
  const invalid = [
    { ...full, modes: block.modes - 1 },
    { ...full, trace: { ...full.trace, bins } },
    { ...full, voices: rest },
    { ...full, voices: [{ ...first, prime: first.prime + 88 }, ...rest] },
    { ...full, voices: [{ ...first, rank: first.rank + 1 }, ...rest] },
  ];
  for (const frame of invalid) {
    assert.equal(frames.at(block, 2, 3, durationForGap(1)), null);
    answer(frame);
    answer(full); // The failed request's id has expired.
  }
  assert.deepEqual(errors, invalid.map(() => 'Invalid spectral frame'));
});

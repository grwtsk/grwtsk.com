import assert from 'node:assert/strict';
import test from 'node:test';
import { createBandPredictor, createMicrophone } from '../src/chamber/audio/microphone.js';
import { createAnticipation } from '../src/chamber/memory/anticipation.js';
import { createInterplay } from '../src/chamber/audio/interplay.js';

const fft = 4096;
const quiet = () => new Float32Array(fft / 2).fill(-Infinity);

test('frequency bands forecast attacks, decay to silence and track sample rate', () => {
  for (const rate of [44100, 48000, 96000]) {
    for (const [index, hz] of [150, 440, 1100, 4000].entries()) {
      const predictor = createBandPredictor(rate, fft);
      const spectrum = quiet();
      predictor.observe(spectrum, 0);
      assert.equal(predictor.predict(0.12), null);
      spectrum[Math.round(hz * fft / rate)] = -36;
      predictor.observe(spectrum, 0.05);
      const present = predictor.predict(0.05);
      const future = predictor.predict(0.17);
      assert.ok(future[index] > present[index]);
      future.forEach((power, i) => {
        assert.ok(power >= 0 && power <= 1);
        if (i !== index) assert.equal(power, 0);
      });
      predictor.observe(quiet(), 0.11);
      assert.ok(predictor.predict(0.23)[index] < predictor.predict(0.11)[index]);
      predictor.observe(quiet(), 1);
      assert.equal(predictor.predict(1.12), null);
    }
  }
});

test('quiet sounds, register, onset and noise texture are bounded and fade out in silence', () => {
  const p = createBandPredictor(48000, fft);
  const spectrum = quiet();
  spectrum[13] = -92;
  p.observe(spectrum, 0);
  assert.equal(p.ambient, null);
  assert.equal(p.atFrequency(150, 0.12), null);
  spectrum[13] = -90;
  p.observe(spectrum, 0.1);
  const quietTone = p.ambient;
  assert.ok(quietTone.level > 0 && quietTone.level < 0.03);
  assert.ok(quietTone.onset > 0);
  spectrum[13] = -52;
  p.observe(spectrum, 0.2);
  const attack = p.ambient;
  p.observe(spectrum, 2.2);
  const steady = p.ambient;
  assert.ok(Math.abs(steady.level - 0.5) < 1e-6);
  assert.ok(steady.onset < attack.onset);
  assert.ok(steady.texture < 1e-6);
  spectrum[13] = -Infinity;
  spectrum[400] = -52;
  p.observe(spectrum, 2.25);
  const changing = p.ambient;
  p.observe(spectrum, 2.8);
  assert.ok(changing.brightness > steady.brightness && changing.brightness < p.ambient.brightness);
  assert.ok(p.ambient.bands[3] > p.ambient.bands[0]);
  p.observe(spectrum.fill(-70), 3.4);
  const { level, onset, texture, brightness, bands } = p.ambient;
  assert.ok(texture > 0.99);
  assert.ok([level, onset, texture, brightness, ...bands].every(x => x >= 0 && x <= 1));
  p.observe(quiet(), 4.4);
  assert.equal(p.ambient, null);
  assert.equal(p.atFrequency(150, 4.52), null);
});

test('interpolated frequency forecasts separate two tones in one band and retain a slower memory', () => {
  for (const [sampleRate, size] of [[48000, 4096], [96000, 8192]]) {
    const hz = j => j * sampleRate / size;
    const p = createBandPredictor(sampleRate, size);
    const spectrum = new Float32Array(size / 2).fill(-Infinity);
    spectrum[36] = -44;
    p.observe(spectrum, 0);
    const a = p.atFrequency(hz(36), 0.12);
    assert.ok(a.prediction > a.present && a.present > a.memory && a.memory > 0);
    assert.equal(p.atFrequency(hz(42), 0.12).prediction, 0);
    const midpoint = p.atFrequency(hz(36.5), 0.12);
    for (const key of ['prediction', 'present', 'memory']) assert.equal(midpoint[key], a[key] / 2);
    p.observe(spectrum, 1);
    spectrum[36] = -Infinity;
    spectrum[42] = -44;
    p.observe(spectrum, 1.18);
    const fading = p.atFrequency(hz(36), 1.3);
    const rising = p.atFrequency(hz(42), 1.3);
    assert.ok(fading.prediction < rising.prediction);
    assert.ok(fading.memory > rising.memory);
    assert.ok(p.ambient.bands[1] > 0);
    assert.deepEqual(p.atFrequency(1), p.atFrequency(70));
    assert.deepEqual(p.atFrequency(20000), p.atFrequency(8000));
  }
});

test('a quiet new frequency cannot inherit a loud decaying forecast from its neighbor', () => {
  const p = createBandPredictor(48000, fft);
  const tone = quiet();
  const hz = k => k * 48000 / fft;
  tone[40] = -12;
  for (let i = 0; i <= 20; i++) p.observe(tone, i * 0.02);
  tone[40] = -Infinity;
  tone[41] = -85;
  p.observe(tone, 0.42);
  const next = p.atFrequency(hz(41), 0.54);
  const between = p.atFrequency(hz(40.5), 0.54);
  assert.equal(between.measuredHz, hz(41));
  assert.equal(between.prediction, next.prediction / 2);
  assert.equal(p.atFrequency(hz(40), 0.54).prediction, 0);
});

test('each 120 ms bin forecast is scored once against the due level despite frame jitter', () => {
  const p = createBandPredictor(48000, fft);
  const tone = quiet();
  const hz = 40 * 48000 / fft;
  tone[40] = -42;
  p.observe(tone, 0);
  const first = p.atFrequency(hz, 0.12);
  assert.equal(first.measuredHz, hz);
  assert.equal(first.accuracy, null);
  p.observe(tone, 0.11);
  const before = p.atFrequency(hz);
  assert.equal(before.accuracy, null);
  p.observe(tone, 0.14);
  const after = p.atFrequency(hz);
  const due = before.present + (after.present - before.present) / 3;
  assert.ok(Math.abs(after.accuracy - (1 - Math.abs(due - first.prediction))) < 1e-6);
  p.observe(tone, 0.16);
  assert.equal(p.atFrequency(hz).accuracy, after.accuracy);
  p.observe(tone, 0.6);
  assert.equal(p.atFrequency(hz).accuracy, null, 'discard stale comparisons across a stall');
});

test('one stable and one surprising tone retain independent scores as the knots move', () => {
  const p = createBandPredictor(48000, fft);
  const hz = bin => bin * 48000 / fft;
  const tones = quiet();
  tones[36] = tones[43] = -75;
  for (let i = 0; i <= 120; i++) p.observe(tones, i * 0.02);
  const stable = p.atFrequency(hz(36), 2.52);
  assert.ok(stable.accuracy > 0.99);
  tones[43] = -12;
  for (let i = 121; i <= 126; i++) p.observe(tones, i * 0.02);
  const surprised = p.atFrequency(hz(43), 2.64);
  assert.ok(surprised.accuracy >= 0 && surprised.accuracy < stable.accuracy - 0.05);
  assert.ok(p.atFrequency(hz(36), 2.64).accuracy > 0.99);
  // The same overtone is supported by two adjacent, widely separated knots.
  for (const [left, center, right] of [[20, 35, 53], [35, 53, 80]]) {
    const knot = p.atFrequency(hz(center), 2.64, hz(left), hz(right));
    assert.equal(knot.measuredHz, hz(43));
    assert.equal(knot.accuracy, surprised.accuracy);
  }
  const half = p.atFrequency(hz(43.5), 2.64);
  assert.equal(half.measuredHz, hz(43));
  assert.equal(half.accuracy, surprised.accuracy);
});

test('silence, residual memory and zero predictions cannot report a measured frequency', () => {
  const p = createBandPredictor(48000, fft);
  const hz = bin => bin * 48000 / fft;
  const tones = quiet();
  assert.equal(p.hasSignal, false);
  tones[40] = -12;
  for (let i = 0; i <= 20; i++) p.observe(tones, i * 0.02);
  assert.equal(p.hasSignal, true);
  tones[40] = -91;
  p.observe(tones, 0.54);
  const zero = p.atFrequency(hz(40), 0.66);
  assert.equal(zero.prediction, 0);
  assert.equal(zero.measuredHz, null);
  assert.equal(zero.accuracy, null);
  tones[40] = -Infinity;
  tones[80] = -36;
  p.observe(tones, 0.56);
  const tail = p.atFrequency(hz(40), 0.56, hz(25), hz(60));
  assert.ok(tail.memory > 0 && tail.present > 0);
  assert.equal(tail.measuredHz, null, 'another live tone does not validate this bin');
  p.observe(quiet(), 0.58);
  assert.equal(p.hasSignal, false);
  const silent = p.atFrequency(hz(80));
  assert.ok(silent.present > 0);
  assert.equal(silent.measuredHz, null);
  assert.equal(silent.accuracy, null);
  for (let i = 30; i <= 100; i++) p.observe(quiet(), i * 0.02);
  p.observe(tones, 2.02);
  assert.equal(p.atFrequency(hz(80)).accuracy, null, 'silence does not inflate accuracy');
});

function session(input) {
  const chamber = {
    equalizer: { forecast: () => input, ambient: input && { bands: input } },
    time: { queue: [], running: true, muted: false },
    synth: { playing: true, audio: { currentTime: 0.1 }, notes: [0, 2, 4] },
    acoustics: { roomOn: true },
    skin: { enabled: true },
    ink: { orbit: true, graph: true, angle: () => 0 },
    crests: { cursor: 2 },
    beats: { field: () => 0 },
    adaptation: { shape: [0, 0, 0, 0] },
    windowProfile: { clamp: (x, lo, hi) => Math.max(lo, Math.min(x, hi)) },
    recurring: { save: () => [{ count: 3, sig: Array.from({ length: 4 }, () => Array(13).fill(0.4)) }] },
  };
  chamber.anticipation = createAnticipation(chamber);
  chamber.interplay = createInterplay(chamber);
  return chamber;
}

test('with no motif, a mic forecast moves the drawing and the next phrase without training on fictional observations', () => {
  const c = session([0, 0.8, 0, 0]);
  const leg = { ticks: 2 };
  const before = c.interplay.phrase();
  const memory = JSON.stringify(c.anticipation.save());
  c.anticipation.predict(leg, 0.22);
  c.anticipation.step();
  assert.deepEqual(leg.modalPreview, [0, 0.8, 0, 0]);
  assert.equal(leg.forecast, undefined);
  assert.ok(c.anticipation.field(1, 0) > 0);
  assert.ok(c.interplay.phrase().ratio < before.ratio);
  assert.ok(c.anticipation.drive.every(v => Math.abs(v) <= 1));
  assert.equal(JSON.stringify(c.anticipation.save()), memory);
  c.equalizer.forecast = () => null;
  c.equalizer.ambient = null;
  for (let i = 0; i < 30; i++) {
    c.synth.audio.currentTime += 0.1;
    c.anticipation.step();
  }
  assert.ok(c.anticipation.drive.every(v => Math.abs(v) < 1e-9));
});

test('the mic affects only the four predicted powers at scheduling and cannot revise a queued forecast', () => {
  const plain = session(null);
  const c = session([0.8, 0, 0, 0]);
  const next = () => ({ ticks: 2, memoryNote: {}, x: 3, y: 5 });
  const reference = next();
  const leg = next();
  plain.anticipation.predict(reference, 0.22);
  c.anticipation.predict(leg, 0.22);
  const { expected } = leg.forecast;
  assert.deepEqual(expected.slice(0, 7), reference.forecast.expected.slice(0, 7));
  assert.ok(expected[7] > reference.forecast.expected[7]);
  assert.ok(expected[8] < reference.forecast.expected[8]);
  assert.deepEqual([leg.x, leg.y, leg.ticks], [3, 5, 2]);
  const frozen = structuredClone(leg.forecast);
  c.equalizer.forecast = () => [0, 0, 0, 1];
  c.anticipation.predict(leg, 0.3);
  assert.deepEqual(leg.forecast, frozen);
  const later = next();
  c.anticipation.predict(later, 0.3);
  assert.ok(later.forecast.expected[10] > expected[10]);
});

function mockMicrophone(t, getUserMedia) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia } } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  });
}

const track = () => Object.assign(new EventTarget(), {
  kind: 'audio',
  enabled: true,
  readyState: 'live',
  getSettings() { return { echoCancellation: false }; },
  stop() { this.readyState = 'ended'; },
});
const stream = (...tracks) => ({ getTracks: () => tracks });

test('capture requires a secure visible top-level page and a user gesture', async t => {
  const lifetime = new AbortController();
  let calls = 0;
  mockMicrophone(t, async () => {
    calls++;
    throw new DOMException('No device', 'NotFoundError');
  });
  const page = { isSecureContext: true };
  page.top = page;
  const activation = navigator.userActivation = { isActive: true };
  globalThis.window = page;
  globalThis.document = { hidden: false };
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
  });
  const mic = createMicrophone({ time: { armed: true }, synth: { audio: {} }, lifetime: lifetime.signal });
  for (const [obj, key, blocked] of [
    [page, 'isSecureContext', false], [page, 'top', {}], [document, 'hidden', true],
    [activation, 'isActive', false],
  ]) {
    const previous = obj[key];
    obj[key] = blocked;
    await mic.start();
    assert.equal(calls, 0);
    obj[key] = previous;
  }
  await mic.start();
  assert.equal(calls, 1);
});

test('only a verified echo-free audio track can reach the analyser, with no relaxed retries', async t => {
  const warnings = t.mock.method(console, 'warn', () => {});
  const lifetime = new AbortController();
  const time = { armed: true, muted: false };
  let requests = 0, attachments = 0, result;
  mockMicrophone(t, async () => {
    requests++;
    if (!result) throw new DOMException('Cannot disable echo cancellation', 'OverconstrainedError');
    return result;
  });
  const audio = { createMediaStreamSource() { attachments++; } };
  const mic = createMicrophone({ time, synth: { audio }, lifetime: lifetime.signal });
  await mic.start();
  assert.equal(requests, 1);
  const cases = [
    [Object.assign(track(), { getSettings: () => ({ echoCancellation: true }) })],
    [Object.assign(track(), { getSettings: () => ({ echoCancellation: 'remote-only' }) })],
    [Object.assign(track(), { getSettings: () => ({}) })],
    [Object.assign(track(), { getSettings: undefined })],
    [Object.assign(track(), { kind: 'video' })],
    [track(), Object.assign(track(), { kind: 'video' })],
    [track(), track()],
    [],
  ];
  for (const tracks of cases) {
    result = stream(...tracks);
    await mic.start();
    assert.ok(tracks.every(item => item.readyState === 'ended'));
    assert.equal(mic.sample(), null);
  }
  assert.equal(requests, 1 + cases.length);
  assert.equal(attachments, 0);
  assert.equal(warnings.mock.callCount(), 5);
  assert.equal(time.armed, true);
});

test('a superseded grant cannot attach to or close a newer stream and disposal releases the device', async t => {
  const lifetime = new AbortController();
  const requests = [];
  const options = [];
  mockMicrophone(t, constraints => {
    options.push(constraints);
    return new Promise(resolve => requests.push(resolve));
  });
  const attached = [];
  let reads = 0, buffer;
  const audio = {
    currentTime: 0,
    sampleRate: 48000,
    createMediaStreamSource(s) {
      attached.push(s.getTracks()[0]);
      return { connect() {}, disconnect() {} };
    },
    createAnalyser: () => ({
      get frequencyBinCount() { return this.fftSize / 2; },
      getFloatFrequencyData(data) {
        reads++;
        buffer = data;
        data.fill(-Infinity);
        data[40] = -30;
      },
      disconnect() {},
    }),
  };
  const gate = [];
  const time = { armed: false, running: false };
  const mic = createMicrophone({ synth: { audio, allowOutput: value => gate.push(value) }, time, lifetime: lifetime.signal });
  await mic.start();
  assert.equal(requests.length, 0);
  time.armed = true;
  const older = track(), newer = track();
  const pending = mic.start();
  mic.stop();
  const active = mic.start();
  requests[1](stream(newer));
  await active;
  requests[0](stream(older));
  await pending;
  assert.deepEqual(attached, [newer]);
  assert.equal(older.readyState, 'ended');
  assert.equal(newer.readyState, 'live');
  assert.deepEqual(options[1], {
    video: false,
    audio: { channelCount: 1, echoCancellation: { exact: false }, noiseSuppression: false, autoGainControl: false },
  });
  assert.equal(mic.sample(), mic.ambient);
  assert.equal(mic.hasSignal, true, 'capture starts while waiting for the score to advance');
  assert.equal(mic.atFrequency(468.75).measuredHz, 468.75);
  assert.ok(mic.forecast(0.1)[1] > 0);
  assert.equal(buffer.length, 2048);
  assert.ok(buffer.every(db => db === -Infinity), 'discard analyser output after processing');
  audio.currentTime = 0.015;
  assert.ok(mic.atFrequency(468.75, 0.1).prediction > 0);
  mic.sample();
  mic.forecast(0.12);
  assert.equal(reads, 1);
  audio.currentTime = 0.025;
  mic.forecast(0.15);
  mic.sample();
  assert.equal(reads, 2);
  newer.muted = true;
  assert.equal(mic.hasSignal, false);
  assert.equal(mic.forecast(0.1), null);
  assert.equal(mic.ambient, null);
  assert.equal(mic.atFrequency(468.75), null);
  mic.stop();
  assert.equal(mic.sample(), null);
  const highRate = track();
  audio.sampleRate = 96000;
  const restart = mic.start();
  requests[2](stream(highRate));
  await restart;
  assert.ok(mic.sample());
  assert.equal(buffer.length, 4096);
  gate.length = 0;
  highRate.dispatchEvent(new Event('ended'));
  assert.deepEqual(gate, [false], 'device loss shuts the output gate immediately');
  assert.equal(mic.hasSignal, false);
  const final = track();
  const reconnect = mic.start();
  requests[3](stream(final));
  await reconnect;
  assert.ok(mic.sample());
  lifetime.abort();
  assert.equal(newer.readyState, 'ended');
  assert.equal(highRate.readyState, 'ended');
  assert.equal(final.readyState, 'ended');
  assert.equal(mic.ambient, null);
  assert.equal(mic.forecast(0.1), null);
});

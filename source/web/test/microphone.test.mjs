import assert from 'node:assert/strict';
import test from 'node:test';
import { createBandPredictor, createMicrophone } from '../src/chamber/audio/microphone.js';
import { createAnticipation } from '../src/chamber/memory/anticipation.js';
import { createInterplay } from '../src/chamber/audio/interplay.js';

const fft = 2048;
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

function session(input) {
  const chamber = {
    microphone: { forecast: () => input },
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
  c.microphone.forecast = () => null;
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
  c.microphone.forecast = () => [0, 0, 0, 1];
  c.anticipation.predict(leg, 0.3);
  assert.deepEqual(leg.forecast, frozen);
  const later = next();
  c.anticipation.predict(later, 0.3);
  assert.ok(later.forecast.expected[10] > expected[10]);
});

test('a superseded grant cannot attach to or close a newer stream and disposal releases the device', async t => {
  const lifetime = new AbortController();
  const requests = [];
  const devices = { getUserMedia: () => new Promise(resolve => requests.push(resolve)) };
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: devices } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  });
  const track = () => Object.assign(new EventTarget(), {
    enabled: true,
    readyState: 'live',
    stop() { this.readyState = 'ended'; },
  });
  const stream = t => ({ getTracks: () => [t], getAudioTracks: () => [t] });
  const attached = [];
  const audio = {
    currentTime: 0,
    sampleRate: 48000,
    createMediaStreamSource(s) {
      attached.push(s.getTracks()[0]);
      return { connect() {}, disconnect() {} };
    },
    createAnalyser: () => ({
      frequencyBinCount: fft / 2,
      getFloatFrequencyData(data) { data.fill(-Infinity); data[20] = -30; },
      disconnect() {},
    }),
  };
  const mic = createMicrophone({ synth: { audio }, time: { running: true }, lifetime: lifetime.signal });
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
  assert.ok(mic.forecast(0.1)[1] > 0);
  newer.muted = true;
  assert.equal(mic.forecast(0.1), null);
  lifetime.abort();
  assert.equal(newer.readyState, 'ended');
  assert.equal(mic.forecast(0.1), null);
});

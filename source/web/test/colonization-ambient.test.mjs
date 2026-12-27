import assert from 'node:assert/strict';
import test from 'node:test';
import { ambientInput } from '../src/colonization/ambient.js';

function microphone(echoCancellation = false) {
  const track = Object.assign(new EventTarget(), {
    readyState: 'live',
    getSettings: () => ({ echoCancellation }),
    stop() { this.readyState = 'ended'; },
  });
  return { track, getTracks: () => [track], getAudioTracks: () => [track] };
}

function fixture(t, sampleRate = 40960) {
  const requests = [], contexts = [], changes = [];
  const controller = new AbortController();
  const mediaDevices = {
    getUserMedia(constraints) {
      const request = Promise.withResolvers();
      requests.push({ ...request, constraints });
      return request.promise;
    },
  };
  class Context extends EventTarget {
    state = 'suspended';
    currentTime = 0;
    sampleRate = sampleRate;
    tones = [];
    constructor() { super(); contexts.push(this); }
    async resume() { this.state = 'running'; }
    async close() { this.state = 'closed'; }
    createAnalyser() {
      return this.analyser = {
        get frequencyBinCount() { return this.fftSize / 2; },
        getFloatFrequencyData: bins => {
          bins.fill(-Infinity);
          for (const [hz, db] of this.tones) bins[Math.round(hz * this.analyser.fftSize / sampleRate)] = db;
        },
      };
    }
    createMediaStreamSource(stream) {
      this.stream = stream;
      return {
        connect: node => { this.connected = node; },
        disconnect: () => { this.connected = undefined; },
      };
    }
  }
  for (const [name, value] of Object.entries({ AudioContext: Context, navigator: { mediaDevices } })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, name, old);
      else delete globalThis[name];
    });
  }
  const input = ambientInput(controller.signal, active => changes.push(active));
  return { ...input, controller, requests, contexts, changes };
}

const formats = [[44100, 4096], [96000, 8192]];
for (const [rate, fftSize] of formats) test(`mic retains every positive FFT bin at ${rate} Hz`, async t => {
  const { toggle, stop, sample, requests, contexts, changes } = fixture(t, rate);
  assert.equal(contexts.length, 0);
  assert.equal(requests.length, 0);
  const pending = toggle(), stream = microphone();
  assert.equal(sample(), undefined);
  assert.deepEqual(requests[0].constraints, {
    video: false,
    audio: { channelCount: 1, echoCancellation: { exact: false }, noiseSuppression: false, autoGainControl: false },
  });
  requests[0].resolve(stream);
  await pending;
  const [context] = contexts;
  assert.equal(context.stream, stream);
  assert.equal(context.connected, context.analyser);
  assert.equal(context.analyser.fftSize, fftSize);
  assert.equal(context.analyser.smoothingTimeConstant, 0);
  assert.deepEqual(changes, [true]);
  const spectrum = sample(), { binHz, power } = spectrum;
  assert.equal(binHz, rate / fftSize);
  assert.deepEqual(power, new Float64Array(fftSize / 2));
  // Include adjacent tones in the same former band, the first bin
  // below 70 Hz and all the way to the last bin just below Nyquist.
  context.tones = Array.from(power, (_, i) => [i * binHz, -(i % 141)]);
  context.tones[4][1] = NaN;
  context.tones[8][1] = Infinity;
  context.tones[12][1] = 6;
  context.currentTime = 0.06;
  assert.equal(sample(), spectrum);
  assert.equal(spectrum.power, power);
  const attack = power.slice();
  for (let i = 0; i < power.length; i++) {
    if (i === 0 || i === 4 || i === 8) assert.equal(attack[i], 0);
    else {
      const target = i === 12 ? 1 : 10 ** (-(i % 141) / 10);
      assert.ok(Math.abs(attack[i] / target - (1 - Math.exp(-1))) < 1e-12);
    }
  }
  context.tones = [[0, 0], [binHz, 0]];
  context.currentTime += 0.24;
  assert.equal(sample(), spectrum);
  assert.equal(power[0], 0);
  assert.ok(Math.abs(power[1] - (1 - (1 - attack[1]) * Math.exp(-4))) < 1e-12);
  for (let i = 2; i < power.length; i++) {
    if (!attack[i]) assert.equal(power[i], 0);
    else assert.ok(Math.abs(power[i] / attack[i] - 1 / Math.E) < 1e-12);
  }
  await toggle();
  stop();
  assert.equal(sample(), undefined);
  assert.equal(stream.track.readyState, 'ended');
  assert.equal(context.connected, undefined);
  assert.equal(context.state, 'closed');
  assert.deepEqual(changes, [true, false]);
});

test('denied permission and unverified echo settings leave capture off and permit retry', async t => {
  const { toggle, sample, requests, contexts, changes } = fixture(t);
  const denied = toggle();
  requests[0].reject(new Error('permission denied'));
  await denied;
  const retry = toggle(), stream = microphone(true);
  requests[1].resolve(stream);
  await retry;
  assert.equal(stream.track.readyState, 'ended');
  assert.ok(contexts.every(c => c.state === 'closed' && !c.connected));
  assert.equal(sample(), undefined);
  assert.ok(!changes.includes(true));
});

test('a late grant or rejection cannot replace or stop the new session', async t => {
  const { toggle, sample, requests, contexts, changes, controller } = fixture(t);
  const late = toggle();
  await toggle();
  const denied = toggle();
  await toggle();
  const retry = toggle(), stream = microphone(), old = microphone();
  requests[2].resolve(stream);
  await retry;
  requests[0].resolve(old);
  requests[1].reject(new Error('stale'));
  await Promise.all([late, denied]);
  assert.equal(old.track.readyState, 'ended');
  assert.equal(stream.track.readyState, 'live');
  assert.equal(changes.at(-1), true);
  assert.ok(sample().power.every(level => level === 0));
  controller.abort();
  assert.equal(stream.track.readyState, 'ended');
  assert.equal(changes.at(-1), false);
  assert.ok(contexts.every(c => c.state === 'closed'));
  await toggle();
  assert.equal(requests.length, 3);
});

test('track loss, interrupted context and abort during permission release the device', async t => {
  const { toggle, sample, requests, contexts, controller } = fixture(t);
  for (const event of ['ended', 'statechange', 'abort']) {
    const pending = toggle(), stream = microphone(), context = contexts.at(-1);
    if (event === 'abort') controller.abort();
    requests.at(-1).resolve(stream);
    await pending;
    if (event === 'ended') stream.track.dispatchEvent(new Event('ended'));
    if (event === 'statechange') {
      context.state = 'interrupted';
      context.dispatchEvent(new Event('statechange'));
    }
    assert.equal(context.state, 'closed');
    assert.equal(stream.track.readyState, 'ended');
    assert.equal(sample(), undefined);
  }
});

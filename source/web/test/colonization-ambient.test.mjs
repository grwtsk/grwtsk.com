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
          for (const [hz, db] of this.tones) bins[hz * this.analyser.fftSize / sampleRate] = db;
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

// Both rates put every edge exactly on a bin, testing half-open boundaries.
for (const rate of [40960, 81920]) test(`local microphone bands and envelopes at ${rate} Hz`, async t => {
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
  assert.equal(context.analyser.fftSize, rate / 10);
  assert.deepEqual(changes, [true]);
  assert.deepEqual(sample(), [0, 0, 0]);
  context.tones = [[60, 0], [70, -52], [240, -52], [250, -32], [300, NaN], [2200, 0], [8000, 0]];
  context.currentTime = 0.06;
  const attack = [...sample()];
  const expected = [(40 + 10 * Math.log10(2)) / 80, 0.75, 1];
  for (let i = 0; i < 3; i++)
    assert.ok(Math.abs(attack[i] - expected[i] * (1 - Math.exp(-1))) < 1e-12);
  context.tones = [[60, 0], [8000, 0]];
  context.currentTime += 0.24;
  const decay = sample();
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(decay[i] - attack[i] / Math.E) < 1e-12);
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
  assert.deepEqual(sample(), [0, 0, 0]);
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

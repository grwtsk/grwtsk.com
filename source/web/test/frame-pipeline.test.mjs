import assert from 'node:assert/strict';
import test from 'node:test';
import { createFrames } from '../src/chamber/frames.js';
import { createConvolver } from '../src/chamber/convolution.js';
import { traceBands } from '../src/chamber/trace.js';
import { sampleRate } from '../src/chamber/additive.js';

const points = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31];
const scores = Float64Array.from({ length: 32 }, (_, n) => points.includes(n) ? 1 : 0);
const dense = { points, scores, first: 0, high: 3112287, modes: 6_000_000, memory: Uint8Array.of(1) };
const tiny = { points, scores, first: 0, high: 310, modes: 130, memory: Uint8Array.of(2) };
const leg = (i, block = dense) => [block, points[i], points[i + 1], 0.5];

function pipeline(t, device = {}) {
  const workers = [];
  class Worker {
    messages = [];
    constructor() { workers.push(this); }
    terminate() { this.stopped = true; }
    postMessage(message) { this.messages.push(message); }
    fail() { this.onerror({ preventDefault() {} }); }
    answer(block = dense, changes = {}) {
      const { id, p, next, duration, selected } = this.messages.at(-1);
      const { high, modes } = block;
      const bins = new Uint32Array(traceBands);
      bins[0] = modes;
      const data = new Float64Array(traceBands);
      const trace = { count: modes, bins, power: data, real: data, imag: data };
      const frame = {
        p, next, high, modes, trace, voices: createConvolver().finish(selected, p), outsideCount: modes,
        pcm: new Float32Array(Math.round(duration * sampleRate)),
        phrasing: { timing: 0, tempo: 0, cents: [0, 0, 0, 0, 0] }, ...changes,
      };
      this.onmessage({ data: { id, frame } });
      return frame;
    }
  }
  const globals = {
    Worker,
    navigator: { hardwareConcurrency: 8, deviceMemory: 8, ...device },
    matchMedia: () => ({ matches: !!device.coarse }),
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  const ready = t.mock.fn(), onError = t.mock.fn();
  const frames = createFrames({ ready, onError });
  t.after(frames.dispose);
  return { ...frames, workers, ready, onError };
}

test('one same-block successor overlaps the requested crossing even with reversed replies', t => {
  const { at, prefetch, workers, ready, onError } = pipeline(t);
  prefetch(...leg(1));
  assert.equal(workers.length, 0);
  assert.equal(at(...leg(0)), null);
  prefetch(...leg(2));
  prefetch(...leg(1, { ...dense }));
  assert.equal(workers.length, 1);
  prefetch(...leg(1));
  assert.equal(at(...leg(0)), null);
  prefetch(...leg(1));
  assert.equal(workers.length, 2);
  const [a, b] = workers;
  for (const worker of workers) {
    assert.equal(worker.messages.length, 1);
    assert.equal(worker.messages[0].memory, dense.memory);
  }
  const second = b.answer();
  assert.equal(at(...leg(0)), null);
  prefetch(...leg(1));
  assert.equal(b.messages.length, 1);
  const first = a.answer();
  assert.equal(at(...leg(0)), first);
  assert.equal(at(...leg(1)), second);
  assert.equal(ready.mock.callCount(), 2);
  assert.equal(onError.mock.callCount(), 0);
});

test('workers alternate without resending a window and release it on a small block', t => {
  const { at, prefetch, workers, dispose, ready } = pipeline(t);
  at(...leg(0));
  prefetch(...leg(1));
  const [a, b] = workers;
  for (let i = 0; i < 7; i++) {
    const worker = workers[i % 2];
    const frame = worker.answer();
    assert.equal(at(...leg(i)), frame);
    assert.equal(at(...leg(i + 1)), null);
    prefetch(...leg(i + 2));
    assert.equal(worker.messages.at(-1).p, points[i + 2]);
    assert.equal(worker.messages.at(-1).memory, undefined);
  }
  b.answer();
  a.answer();
  assert.equal(workers.length, 2);
  assert.equal(ready.mock.callCount(), 9);
  for (let i = 1; i <= 8; i++) assert.equal(at(...leg(i)).p, points[i]);
  assert.equal(at(...leg(0, tiny)), null, 'ninth result evicts the oldest');
  assert.ok(b.stopped);
  assert.equal(a.messages.at(-1).memory, tiny.memory);
  dispose();
  a.answer(tiny);
  assert.ok(a.stopped);
  assert.equal(ready.mock.callCount(), 9);
});

for (const [reason, device, block] of [
  ['small window', {}, tiny],
  ['two cores', { hardwareConcurrency: 2 }, dense],
  ['limited memory', { deviceMemory: 2 }, dense],
  ['coarse pointer', { coarse: true }, dense],
  ['mobile device', { userAgentData: { mobile: true } }, dense],
]) {
  test('single worker for ' + reason, t => {
    const { at, prefetch, workers } = pipeline(t, device);
    at(...leg(0, block));
    prefetch(...leg(1, block));
    assert.equal(workers.length, 1);
    assert.equal(workers[0].messages.length, 1);
  });
}

test('losing a speculative worker leaves the requested scan intact', t => {
  const { at, prefetch, workers, onError } = pipeline(t);
  at(...leg(0));
  prefetch(...leg(1));
  const [a, b] = workers;
  b.fail();
  assert.ok(b.stopped && !a.stopped);
  b.answer();
  const first = a.answer();
  assert.equal(at(...leg(0)), first);
  assert.equal(at(...leg(1)), null);
  prefetch(...leg(2));
  assert.equal(workers.length, 2);
  assert.equal(a.messages.at(-1).p, points[1]);
  assert.equal(at(...leg(1)), null);
  const second = a.answer();
  assert.equal(at(...leg(1)), second);
  assert.equal(onError.mock.callCount(), 0);
});

test('a prefetched scan that fails after promotion is retried on the first worker', t => {
  const { at, prefetch, workers, ready } = pipeline(t);
  at(...leg(0));
  prefetch(...leg(1));
  const [a, b] = workers;
  a.answer();
  assert.equal(at(...leg(1)), null);
  b.fail();
  assert.ok(b.stopped && !a.stopped);
  assert.equal(a.messages.at(-1).p, points[1]);
  b.answer();
  assert.equal(ready.mock.callCount(), 1);
  const retry = a.answer();
  assert.equal(at(...leg(1)), retry);
});

test('prefetched frames must pass the same aperture checks', t => {
  const { at, prefetch, workers, ready, onError } = pipeline(t);
  at(...leg(0));
  prefetch(...leg(1));
  workers[1].answer(dense, { voices: [] });
  assert.equal(onError.mock.callCount(), 1);
  assert.match(onError.mock.calls[0].arguments[0].message, /Invalid spectral frame/);
  assert.equal(ready.mock.callCount(), 0);
});

test('one crossing replayed from a different aperture gets a fresh trace', t => {
  const { at, workers } = pipeline(t);
  const original = { ...tiny, base: 2 };
  const neighbor = { ...tiny, base: 258 };
  at(...leg(0, original));
  const frame = workers[0].answer(original);
  assert.equal(at(...leg(0, original)), frame);
  assert.equal(at(...leg(0, neighbor)), null);
  const fresh = workers[0].answer(neighbor);
  assert.equal(at(...leg(0, neighbor)), fresh);
  assert.notEqual(fresh, frame);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createFrames } from '../src/chamber/frames.js';
import { sampleRate } from '../src/chamber/additive.js';
import { createAffine } from '../src/domain/affine.js';
import { packWindow, unpackWindow, windowHeader } from '../src/chamber/score/ordinate-memory.js';
import { createScore } from '../src/chamber/score/closed-points.js';
import { playbackRange, limit, finishAt } from '../src/chamber/score/predictor.js';
import { createTransport } from '../src/chamber/score/transport.js';

// Scheduler fixture only. The real predictor is tested separately. Simulate
// asynchronous worker replies with a sieve built here, never a runtime bank.
function fixture() {
  const sieve = new Uint8Array(limit + 1).fill(1, 2);
  for (let p = 2; p * p <= limit; p++) {
    if (sieve[p]) for (let k = p * p; k <= limit; k += p) sieve[k] = 0;
  }
  const memory = packWindow(Float64Array.from({ length: 14 }, (_, i) => 14 + i), 69, 6);
  function block(x) {
    const range = playbackRange(x);
    const scores = sieve.slice(range.first, range.end + 1);
    const points = [];
    for (let i = 0; i < scores.length; i++) if (scores[i]) points.push(range.first + i);
    return { ...range, scores, points, ...windowHeader(memory), modes: 14, memory };
  }
  return { sieve, block };
}

const noop = () => {};

test('one play schedules the entire day without gaps and stops at the final crossing', async (t) => {
  const { sieve, block } = fixture();
  let now = 0,
    frame,
    timer,
    reply,
    projection;
  const samples = new Float32Array(11 * sampleRate);
  let projections = 0;
  let windows = 0;
  const requests = [];
  class FixtureWorker {
    postMessage({ z, id, x, memory, p, next, duration }) {
      if (p !== undefined) {
        assert.equal(projection, undefined);
        if (memory) {
          this.window = windowHeader(memory);
          windows++;
        }
        const { high, count } = this.window;
        const pcm = samples.subarray(0, Math.round(sampleRate * duration));
        const phrasing = { tempo: Math.cos(p), timing: Math.sin(p), cents: [4, 1, 0, -2, 0] };
        const result = { p, next, high, modes: count, field: { count }, pcm, pianoKey: 60, phrasing };
        projections++;
        // Include preparation times longer than individual twin-prime gaps.
        const at = now + (p < 1000 ? 15 : 450);
        projection = { at, run: () => this.onmessage({ data: { id, frame: result } }) };
        return;
      }
      if (z) return;
      assert.equal(reply, undefined, 'a pending block was replaced');
      requests.push(x);
      // Make subsequent requests take far longer than the audio queue.
      const at = now + (x === 2 ? 120 : 8000);
      reply = { at, run: () => this.onmessage({ data: { id, result: block(x) } }) };
    }
    terminate() {}
  }
  function deliver() {
    const { run } = reply;
    reply = undefined;
    run();
  }

  // Drive the real interval and animation callbacks with a virtual clock.
  const globals = {
    Worker: FixtureWorker,
    setInterval(run, ms) {
      timer = { at: now + ms, ms, run };
      return timer;
    },
    clearInterval() {
      timer = undefined;
    },
    requestAnimationFrame(run) {
      frame = { at: now + 100, run };
      return frame;
    },
    cancelAnimationFrame() {
      frame = undefined;
    },
  };
  for (const [name, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    t.after(() => {
      if (old) Object.defineProperty(globalThis, name, old);
      else delete globalThis[name];
    });
    globalThis[name] = value;
  }

  let scheduled = 0, ticks = 0, previous = 2, beginning, end;
  let early = 0, late = 0, drift = 0;
  let current, running, offset, finished = false;
  const audio = {
    clock: () => now / 1000,
    open: noop,
    schedule({ p, next }, duration, boundary, elapsed) {
      const when = boundary ?? now / 1000 + 0.05;
      if (boundary === undefined) offset = elapsed;
      if (!finished) {
        assert.equal(elapsed, 0);
        assert.equal(p, previous);
        assert.equal(next, sieve.indexOf(1, p + 1));
        assert.ok(duration > 0);
        if (!scheduled) beginning = when;
        else assert.equal(when, end, 'discontinuity between scheduled events');
        assert.ok(when >= now / 1000, 'missed audio deadline');
        const gap = next - p;
        ticks += gap === 1 ? 1 : 1 + gap / 2;
        end = when + duration;
        const nominal = (gap === 1 ? 1 : 1 + gap / 2) * 86400 / 480004;
        assert.ok(duration > 0.5 * nominal && duration < 1.5 * nominal);
        drift = end - beginning - (ticks * 86400) / 480004;
        assert.ok(Math.abs(drift) <= 0.218001, 'boundary displacement must never accumulate');
        if (drift < -0.01) early++;
        if (drift > 0.01) late++;
        previous = next;
        scheduled++;
      }
      return when;
    },
    hush: noop,
    close: noop,
  };

  // Stub the physical outputs and asynchronous worker replies. The real
  // transport still prefetches, checks overlaps, promotes blocks and stops.
  const onError = (error) => { throw error; };
  const score = createScore({
    ordinates: new Float64Array(),
    ready: () => player.ready(),
    onError,
  });
  const frames = createFrames({ ready: () => player.ready(), onError });
  const player = createTransport({
    score, audio, onError,
    makeFrame(block, p, next, duration) {
      assert.ok(block.base <= p && p <= block.last);
      return frames.at(block, p, next, duration);
    },
    render(event, playing) {
      current = event;
      running = playing;
    },
  });
  player.ready();
  await player.toggle();
  while (running) {
    now = Math.min(timer.at, frame.at, reply?.at ?? Infinity, projection?.at ?? Infinity);
    assert.ok(now < 86_401_000, 'the day failed to finish');
    if (reply?.at === now) deliver();
    if (projection?.at === now) {
      const { run } = projection;
      projection = undefined;
      run();
    }
    if (timer?.at === now) {
      timer.at += timer.ms;
      timer.run();
    }
    if (frame?.at === now) frame.run();
  }
  assert.equal(requests.length, 3235);
  requests.forEach((x, i) => assert.equal(x, 2 + i * 256));
  assert.equal(scheduled, 66021);
  assert.equal(projections, 66022);
  assert.equal(windows, requests.length);
  assert.equal(ticks, 480004);
  assert.ok(early > 1000 && late > 1000);
  assert.ok(Math.abs(drift) < 1e-6);
  assert.ok(Math.abs(end - beginning - 86400) < 1e-6);
  assert.equal(previous, 827969);
  assert.equal(current.frame.p, finishAt);
  assert.equal(current.frame.next, finishAt);
  assert.equal(timer, undefined);
  assert.equal(frame, undefined);
  assert.equal(reply, undefined);

  // A second explicit play starts over. A pause during a leg preserves
  // both the visual phase and the exact offset passed to the audio source.
  finished = true;
  await player.toggle();
  assert.equal(requests.at(-1), 2);
  now = reply.at;
  deliver();
  now = projection.at;
  const { run } = projection;
  projection = undefined;
  run();
  assert.equal(current.frame.p, 2);
  assert.equal(current.frame.next, 3);
  now += 100;
  frame.run();
  const paused = current.progress;
  assert.ok(paused > 0 && paused < 1);
  player.pause();
  now += 1000;
  await player.toggle();
  assert.equal(offset, paused * current.duration);
  now += 10;
  frame.run();
  assert.equal(current.progress, paused, 'resume must hold the cursor during audio preroll');
  now += 50;
  frame.run();
  assert.ok(current.progress > paused);
  frames.dispose();
  player.dispose();
  assert.equal(timer, undefined);
  assert.equal(frame, undefined);
});

test('worker fallback replays the selected precision before any presentation', async (t) => {
  const file = (name) => readFileSync(new URL('../public/' + name, import.meta.url));
  const affine = createAffine(new WebAssembly.Module(file('affine.wasm')), { userCount: 0 });
  affine.begin(6, 1_000_000);
  for (let i = 0; i < 6; i++) affine.feed(i, file('spectrum/freq-0' + i + '.bin'));
  const worker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  globalThis.Worker = class { constructor() { throw new Error('No worker available'); } };
  t.after(() => {
    if (worker) Object.defineProperty(globalThis, 'Worker', worker);
    else delete globalThis.Worker;
  });
  const { promise, resolve, reject } = Promise.withResolvers();
  const score = createScore({ ordinates: affine.finish(), ready: resolve, onError: reject });
  t.after(score.dispose);
  assert.equal(score.at(2), null);
  await promise;
  const block = score.at(97);
  assert.equal(block.points.find((q) => q > 97), 101);
  const { z } = unpackWindow(block.memory);
  assert.equal(z.length, block.count);
  assert.equal(block.modes, block.count);
  assert.ok(block.modes > 1000);
  assert.equal(block.scores.length, block.end - block.first + 1);
  assert.ok(z.every((g) => Number.isInteger(g * 2 ** block.bits)));
  assert.equal(affine.snapshot().userCount, 0);
});

test('bad worker output fails explicitly and late messages cannot replace a block', (t) => {
  const { block } = fixture();
  const worker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  let receive;
  globalThis.Worker = class {
    postMessage({ id }) {
      if (id) receive = (result) => this.onmessage({ data: { id, result } });
    }
    terminate() {}
  };
  t.after(() => {
    if (worker) Object.defineProperty(globalThis, 'Worker', worker);
    else delete globalThis.Worker;
  });
  let count = 0;
  const errors = [];
  const score = createScore({
    ordinates: new Float64Array(),
    ready: () => count++,
    onError: (error) => errors.push(error.message),
  });
  score.at(2);
  receive({ ...block(2), scores: null });
  assert.deepEqual(errors, ['Invalid spectral block']);
  assert.equal(count, 0);
  score.at(2);
  receive(block(2));
  const active = score.at(2);
  score.enter(active);
  const incoming = block(active.last + 1);
  incoming.scores[0] = 1 - incoming.scores[0];
  receive(incoming);
  assert.deepEqual(errors, ['Invalid spectral block', 'Conflicting spectral overlap']);
  assert.equal(score.at(2), active);
  assert.equal(count, 1);
  score.dispose();
  receive(block(2));
  assert.equal(count, 1);
});

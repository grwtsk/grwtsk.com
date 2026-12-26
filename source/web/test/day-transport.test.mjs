import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createFrames } from '../src/chamber/frames.js';
import { createConvolver } from '../src/chamber/convolution.js';
import { traceBands } from '../src/chamber/trace.js';
import { sampleRate } from '../src/chamber/additive.js';
import { createAffine } from '../src/domain/affine.js';
import { packWindow, unpackWindow, windowHeader } from '../src/chamber/score/ordinate-memory.js';
import { createScore } from '../src/chamber/score/closed-points.js';
import { playbackRange, limit, finishAt } from '../src/chamber/score/predictor.js';
import { createTransport } from '../src/chamber/score/transport.js';
import { anchors } from '../src/chamber/score/time.js';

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

function install(t, globals) {
  for (const [name, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    t.after(() => {
      if (old) Object.defineProperty(globalThis, name, old);
      else delete globalThis[name];
    });
    globalThis[name] = value;
  }
}

test('one play schedules an uninterrupted day and loops at local midnight', async (t) => {
  const { sieve, block } = fixture();
  let now = 0,
    frame,
    timer,
    reply,
    projection;
  const samples = new Float32Array(11 * sampleRate);
  const convolver = createConvolver();
  const bins = new Uint32Array(traceBands);
  bins[0] = 14;
  const data = new Float64Array(traceBands);
  const trace = { count: 14, bins, power: data, real: data, imag: data };
  let projections = 0;
  let windows = 0;
  const requests = [];
  class FixtureWorker {
    postMessage({ z, id, x, memory, p, next, duration, selected }) {
      if (p !== undefined) {
        assert.equal(projection, undefined);
        if (memory) {
          this.window = windowHeader(memory);
          windows++;
        }
        const { high, count } = this.window;
        const pcm = samples.subarray(0, Math.round(sampleRate * duration));
        const phrasing = { tempo: Math.cos(p), timing: Math.sin(p), cents: [4, 1, 0, -2, 0] };
        const result = {
          p, next, high, modes: count, trace, pcm, phrasing,
          voices: convolver.finish(selected, p), outsideCount: count,
        };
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
  install(t, globals);

  let scheduled = 0, ticks = 0, previous = 2, beginning, end;
  let early = 0, late = 0, drift = 0;
  let current, running, looped = false;
  // The first block and frame take 120 + 15 ms to load.
  const wallNow = () => Math.max(0, now - 135) / 1000 % 86400;
  const audio = {
    clock: () => now / 1000,
    open: noop,
    schedule({ p, next }, duration, boundary, elapsed) {
      const when = boundary ?? now / 1000 + 0.025;
      assert.ok(when >= now / 1000, 'missed audio deadline');
      assert.equal(next, sieve.indexOf(1, p + 1));
      assert.ok(duration > 0);
      if (scheduled) {
        assert.equal(elapsed, 0);
        assert.equal(when, end, 'discontinuity between scheduled events');
      } else {
        assert.ok(Math.abs(elapsed - 0.025) < 1e-8);
        beginning = when - elapsed;
        assert.ok(Math.abs(beginning - 0.135) < 1e-8);
      }
      if (previous === finishAt) {
        assert.equal(p, 2);
        assert.ok(Math.abs(when - beginning - 86400) < 1e-6);
        looped = true;
      } else {
        assert.equal(p, previous);
      }
      end = when - elapsed + duration;
      previous = next;
      if (!looped) {
        const gap = next - p;
        ticks += gap === 1 ? 1 : 1 + gap / 2;
        const nominal = (gap === 1 ? 1 : 1 + gap / 2) * 86400 / 480004;
        assert.ok(duration > 0.5 * nominal && duration < 1.5 * nominal);
        drift = end - beginning - (ticks * 86400) / 480004;
        assert.ok(Math.abs(drift) <= 0.218001, 'boundary displacement must never accumulate');
        if (drift < -0.01) early++;
        if (drift > 0.01) late++;
        scheduled++;
      }
      return when;
    },
    hush: noop,
    close: noop,
  };

  // Stub the physical outputs and asynchronous worker replies. The real
  // transport still prefetches, checks overlaps, promotes blocks and loops.
  const onError = (error) => { throw error; };
  const score = createScore({
    ordinates: new Float64Array(),
    ready: () => player.ready(),
    onError,
  });
  const frames = createFrames({ ready: () => player.ready(), onError });
  const player = createTransport({
    score, audio, onError, wallNow,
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
  while (now < 86_400_135 || current?.frame.p !== 2) {
    assert.ok(running, 'playback stopped before midnight rollover');
    now = Math.min(timer.at, frame.at, reply?.at ?? Infinity, projection?.at ?? Infinity);
    assert.ok(now < 86_401_000, 'the day failed to loop');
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
  assert.ok(requests.length >= 3236);
  requests.slice(0, 3235).forEach((x, i) => assert.equal(x, 2 + i * 256));
  assert.equal(requests[3235], 2, 'prepare the first block for midnight');
  assert.equal(scheduled, 66021);
  assert.ok(projections >= scheduled + 1 && projections <= scheduled + 10);
  assert.equal(windows, 3236);
  assert.equal(ticks, 480004);
  assert.ok(early > 1000 && late > 1000);
  assert.ok(Math.abs(drift) < 1e-6);
  assert.ok(looped && running);
  assert.equal(current.frame.next, 3);
  assert.ok(Math.abs(current.progress * current.duration - wallNow()) < 1e-6);
  assert.ok(Math.abs(current.seconds - wallNow()) < 1e-6);
  frames.dispose();
  player.dispose();
  assert.equal(timer, undefined);
  assert.equal(frame, undefined);
});

// With zero phrasing, replaying from midnight gives an independent check
// on the chosen crossing and elapsed time, even for a late worker.
function nominalPosition(sieve, wall) {
  let p = 2, ticks = 0;
  for (let q = 3; q <= finishAt; q++) {
    if (!sieve[q]) continue;
    const nextTicks = ticks + (q - p === 1 ? 1 : 1 + (q - p) / 2);
    if (nextTicks * 86400 / 480004 > wall) break;
    ticks = nextTicks;
    p = q;
  }
  return { p, elapsed: wall - ticks * 86400 / 480004 };
}

function neutralFrame(block, p, next) {
  return { p, next, voices: [], outsideCount: block.modes, phrasing: { tempo: 0, timing: 0 } };
}

test('meter and clock follow the audible chord through preroll, lookahead and a late worker', async t => {
  const first = fixture().block(2);
  const plans = [];
  let now = 0, tick, paint, displayed;
  const wallNow = () => now + 0.06;
  const clock = () => 100 + now;
  const heard = () => clock() - 0.05;
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);
  install(t, {
    setInterval(run) { tick = run; return 1; },
    requestAnimationFrame(run) { paint = run; return 1; },
    clearInterval: noop, cancelAnimationFrame: noop,
  });
  const player = createTransport({
    wallNow,
    score: { at: () => first, enter: noop, dispose: noop },
    audio: {
      clock, heard, open: noop, hush: noop, close: noop,
      schedule({ p }, duration, when, offset) {
        const plan = { when, notes: [{ p, remaining: duration - offset }] };
        plans.push(plan);
        return plan;
      },
    },
    makeFrame: (block, p, next) => p < 5 ? neutralFrame(block, p, next) : null,
    render(event) { displayed = { ...event }; },
    onError(error) { throw error; },
  });
  function advance(time) {
    now = time;
    tick();
    paint();
  }

  player.ready();
  near(displayed.seconds, wallNow());
  assert.equal(displayed.playback, undefined);
  await player.toggle();
  assert.equal(plans.length, 2);
  assert.equal(displayed.playback, plans[0]);
  near(displayed.elapsed, -0.075);
  advance(0.13);
  assert.ok(heard() < plans[1].when && plans[1].when < clock());
  assert.equal(displayed.playback, plans[0]);
  near(displayed.elapsed, heard() - plans[0].when);
  near(displayed.seconds, wallNow() - 0.05);
  near(displayed.progress * displayed.duration, displayed.seconds);
  advance(0.20);
  assert.equal(displayed.playback, plans[1]);
  near(displayed.elapsed, heard() - plans[1].when);
  near(displayed.seconds, wallNow() - 0.05);
  advance(0.60);
  assert.equal(displayed.progress, 1);
  assert.ok(displayed.elapsed > plans[1].notes[0].remaining);
  advance(0.62);
  near(displayed.elapsed, heard() - plans[1].when);
  advance(0.80);
  assert.equal(displayed.playback, null, 'a stalled queue cannot keep its old meters lit');
  near(displayed.seconds, wallNow());
  player.pause();
  const frozen = displayed.seconds;
  now++;
  player.refresh();
  assert.equal(displayed.seconds, frozen);
  player.dispose();
});

test('cold load, resume and clock changes rejoin the local crossing and its elapsed audio', async (t) => {
  const { block, sieve } = fixture();
  const requests = [], replies = [], attacks = [];
  let tick, paint, current, playing, now = 0, wall = 43_200.125;
  install(t, {
    Worker: class {
      postMessage({ id, x }) {
        if (x === undefined) return;
        requests.push(x);
        replies.push(() => this.onmessage({ data: { id, result: block(x) } }));
      }
      terminate() {}
    },
    setInterval(run) { tick = run; return 1; },
    clearInterval() { tick = undefined; },
    requestAnimationFrame(run) { paint = run; return 1; },
    cancelAnimationFrame() { paint = undefined; },
  });
  const audio = {
    clock: () => now,
    open: noop, close: noop, hush: noop,
    schedule({ p }, duration, boundary, elapsed) {
      const when = boundary ?? now + 0.025;
      attacks.push({ p, when, elapsed });
      return when;
    },
  };
  const onError = error => { throw error; };
  const score = createScore({ ordinates: new Float64Array(), ready: () => player.ready(), onError });
  const player = createTransport({
    score, audio, onError, wallNow: () => wall,
    makeFrame: neutralFrame,
    render(event, running) { current = event; playing = running; },
  });
  function checkPosition() {
    tick();
    for (let i = 0; replies.length; i++) {
      assert.ok(i < 3, 'seeking should only load the local block and its lookahead');
      replies.shift()();
    }
    now += 0.05;
    wall += 0.05;
    paint();
    assert.ok(playing);
    const { p, elapsed } = nominalPosition(sieve, wall);
    assert.equal(current.frame.p, p);
    assert.ok(Math.abs(current.progress * current.duration - elapsed) < 1e-6);
    const first = attacks[0];
    assert.equal(first.p, p);
    assert.ok(Math.abs(first.elapsed + now - first.when - elapsed) < 1e-6);
    attacks.length = 0;
  }

  player.ready();
  await player.toggle();
  checkPosition();
  assert.equal(requests[0], 410_626, 'noon should request its own score block directly');
  assert.ok(requests.length <= 2);
  player.pause();
  assert.ok(!playing && !tick && !paint);
  wall += 3600;
  await player.toggle();
  checkPosition();
  wall += 0.5;
  checkPosition();
  wall -= 3600;
  checkPosition();
  player.dispose();
});

// Keep score scans instantaneous to isolate frame latency. A single worker
// can only project one frame at a time, and finished projections are cached.
async function simulateJoin(t, start, latency, length) {
  const { block, sieve } = fixture();
  const blocks = new Map(), frames = new Map(), attacks = [];
  let now = 0, tick, pending;
  install(t, {
    setInterval(run, ms) { tick = { run, ms }; return 1; },
    clearInterval: noop, requestAnimationFrame: noop, cancelAnimationFrame: noop,
  });
  const player = createTransport({
    wallNow: () => (start + now / 1000) % 86400,
    render: noop,
    onError(error) { throw error; },
    score: {
      at(x) {
        const { base } = playbackRange(x);
        if (!blocks.has(base)) blocks.set(base, block(x));
        return blocks.get(base);
      },
      enter: noop, dispose: noop,
    },
    audio: {
      clock: () => now / 1000,
      open: noop, close: noop, hush: noop,
      schedule({ p }, duration, when, elapsed) {
        if (elapsed < duration) attacks.push({ p, when, elapsed });
        return when;
      },
    },
    makeFrame(block, p, next) {
      if (!latency) return neutralFrame(block, p, next);
      if (frames.has(p)) return frames.get(p);
      pending ??= { at: now + latency, frame: neutralFrame(block, p, next) };
      return null;
    },
  });
  player.ready();
  await player.toggle();
  for (let time = tick.ms; time <= length; time += tick.ms) {
    if (pending && pending.at <= time) {
      now = pending.at;
      frames.set(pending.frame.p, pending.frame);
      pending = null;
      player.ready();
    }
    now = time;
    tick.run();
  }
  player.dispose();
  return { attacks, sieve };
}

test('starting 20 ms before midnight joins the first chord inside the audio preroll', async t => {
  const { attacks } = await simulateJoin(t, 86_399.98, 0, 1000);
  const first = attacks[0];
  assert.equal(first.p, 2);
  assert.ok(Math.abs(first.when - first.elapsed - 0.02) < 1e-6);
});

test('three-second frame projections recover from expired notes without starving playback', async t => {
  const { attacks, sieve } = await simulateJoin(t, 43_200, 3000, 30_000);
  assert.ok(attacks.length >= 2, 'a slow projection should not cause an endless chain of expired frames');
  for (const attack of attacks) {
    // Sample one microsecond inside the event. Adding durations and
    // converting cumulative ticks can round to opposite sides of its onset.
    const probe = 1e-6;
    const { p, elapsed } = nominalPosition(sieve, 43_200 + attack.when + probe);
    assert.equal(attack.p, p);
    assert.ok(Math.abs(attack.elapsed + probe - elapsed) < 1e-6);
  }
});

test('a superseded seek cannot evict the re-entered block or its lookahead', t => {
  const { block } = fixture();
  let reply;
  install(t, {
    Worker: class {
      postMessage({ x, id }) {
        if (id) reply = () => this.onmessage({ data: { id, result: block(x) } });
      }
      terminate() {}
    },
  });
  const score = createScore({
    ordinates: new Float64Array(), ready: noop, onError(error) { throw error; },
  });
  t.after(score.dispose);
  score.at(2);
  reply();
  const first = score.at(2);
  score.enter(first);
  reply();
  const second = score.at(first.last + 1);
  assert.ok(second);
  assert.equal(score.at(410_626), null);
  const late = reply;
  score.enter(score.at(2));
  late();
  assert.ok(score.at(2) === first, 'stale seek displaced the active block');
  assert.ok(score.at(first.last + 1) === second, 'stale seek discarded its lookahead');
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

test('a late block can hand over inside its measured overlap without skipping a chord', async t => {
  const { block, sieve } = fixture();
  const first = block(2), second = block(258);
  const { start } = anchors(258);
  const played = [], windows = [];
  let now = 0, tick, paint;
  install(t, {
    setInterval(run) { tick = run; return 1; },
    requestAnimationFrame(run) { paint = run; return 1; },
    clearInterval: noop, cancelAnimationFrame: noop,
  });
  const player = createTransport({
    wallNow: () => start - 0.3 + now,
    score: {
      at(x) { return x <= first.last ? first : now < 5 ? null : second; },
      enter: noop, dispose: noop,
    },
    audio: {
      clock: () => now, open: noop, close: noop, hush: noop,
      schedule({ p }, duration, when, offset) {
        played.push({ p, when, end: when + duration - offset });
        return { when };
      },
    },
    makeFrame(window, p, next) {
      windows.push([p, window.base]);
      if (p > first.last && window === first) {
        assert.ok(p + 44 < window.end && next <= window.end);
        if (now < 0.1) return null;
      }
      return neutralFrame(window, p, next);
    },
    render: noop, onError(error) { throw error; },
  });
  player.ready();
  await player.toggle();
  for (now = 0.05; now < 9; now += 0.05) { tick(); paint(); }
  assert.ok(windows.some(([p, base]) => p > first.last && base === first.base));
  assert.ok(windows.some(([, base]) => base === second.base));
  for (let i = 1; i < played.length; i++) {
    assert.equal(played[i].p, sieve.indexOf(1, played[i - 1].p + 1));
    assert.ok(Math.abs(played[i].when - played[i - 1].end) < 1e-8);
  }
  player.dispose();
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { createTime } from '../src/chamber/score/clock.js';
import { createScore } from '../src/chamber/score/closed-points.js';
import { playbackRange, limit, span } from '../src/chamber/score/predictor.js';
import { createTransport } from '../src/chamber/score/transport.js';

// Scheduler fixture only. The real predictor is tested separately. Simulate
// asynchronous worker replies with a sieve built here, never a runtime bank.
function fixture() {
  const sieve = new Uint8Array(limit + 1).fill(1, 2);
  for (let p = 2; p * p <= limit; p++) {
    if (sieve[p]) for (let k = p * p; k <= limit; k += p) sieve[k] = 0;
  }
  function block(x) {
    const range = playbackRange(x);
    const scores = sieve.slice(range.first, range.end + 1);
    const points = [];
    for (let i = 0; i < scores.length; i++) if (scores[i]) points.push(range.first + i);
    return { ...range, scores, points, high: 1e6, bits: 19 };
  }
  return { sieve, block };
}

const noop = () => {};

test('one play schedules the entire day without gaps and stops at the final crossing', (t) => {
  const { sieve, block } = fixture();
  let now = 0,
    frame,
    timer,
    reply;
  const requests = [];
  class FixtureWorker {
    postMessage({ z, id, x }) {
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
  t.mock.method(console, 'warn', (...args) => assert.fail(args.join(' ')));

  let completed = 0,
    ticks = 0,
    previous = 2,
    beginning,
    end;
  function complete(leg) {
    assert.equal(leg.x, previous);
    assert.equal(leg.y, sieve.indexOf(1, previous + 1));
    assert.ok(leg.a.block.base <= leg.x && leg.x <= leg.a.block.last);
    assert.ok(leg.duration > 0);
    if (completed === 0) beginning = leg.begin;
    else assert.equal(leg.begin, end, 'discontinuity between scheduled events');
    ticks += leg.gap === 1 ? 1 : 1 + leg.gap / 2;
    end = leg.end;
    // Expressive timing carries a bounded offset into the next leg.
    const expected = beginning + ((ticks + leg.timing.lag) * 86400) / 480004;
    assert.ok(Math.abs(end - expected) < 1e-6, 'score drift exceeded one microsecond');
    previous = leg.y;
    completed++;
  }

  // Stub rendering and sound generation, retaining the transport, queue,
  // timing offsets, worker message handling, overlap checks and prefetch.
  const chamber = {
    lifetime: new AbortController().signal,
    ordinates: new Float64Array(0),
    onError(error) {
      throw error;
    },
    crests: { cursor: 2 },
    windowProfile: {
      start: 2,
      span,
      tau: 2 * Math.PI,
      shape: {},
      spectrum: noop,
      clamp: (x, lo, hi) => Math.max(lo, Math.min(x, hi)),
    },
    ink: {},
    resolutionStudy: { cursorCell: () => Math.floor(chamber.crests.cursor) },
    view: { draw: noop, paint: noop, refresh: () => chamber.score.syncAuto() },
    partials: { levelsAt: () => ({ chord: [], lead: 0 }), present: noop },
    synth: {
      sound(playing) {
        this.playing = playing;
      },
    },
    interplay: {
      layers: [{}, {}, {}, { gain: 1 }],
      phrase: () => ({ ratio: 1 + 0.2 * Math.sin(now), gate: 0.2 }),
    },
    counterpoint: { scoreParts: noop, partState: noop },
    echoes: { prepare: noop, arrange: noop, rewind: noop, complete },
    duets: { schedule: noop, arrange: noop },
    anticipation: { predict: noop },
    foresight: { reset: noop },
    spatial: { resetRoutes: noop },
  };
  chamber.time = createTime(chamber);
  chamber.time.clock = () => now / 1000;
  chamber.score = createScore(chamber);
  chamber.transport = createTransport(chamber);
  chamber.view.refresh();
  chamber.transport.toggle();
  while (chamber.time.running) {
    now = Math.min(timer.at, frame.at, reply?.at ?? Infinity);
    assert.ok(now < 86_401_000, 'the day failed to finish');
    if (reply?.at === now) deliver();
    if (timer.at === now) {
      timer.at += timer.ms;
      timer.run();
    }
    if (frame.at === now) frame.run();
  }
  assert.equal(requests.length, 3235);
  requests.forEach((x, i) => assert.equal(x, 2 + i * 256));
  assert.equal(completed, 66021);
  assert.equal(ticks, 480004);
  assert.ok(Math.abs(end - beginning - 86400) < 1e-6);
  assert.equal(previous, 827969);
  assert.equal(chamber.crests.cursor, previous);
  assert.equal(chamber.time.leg, null);
  assert.equal(chamber.time.queue.length, 0);
  assert.equal(chamber.synth.playing, false);
  assert.equal(chamber.score.pending, false);
  assert.equal(timer, undefined);
  assert.equal(frame, undefined);
  assert.equal(reply, undefined);

  // A second explicit play starts over. The endpoint does not auto-loop.
  chamber.transport.toggle();
  assert.equal(chamber.crests.cursor, 2);
  assert.equal(requests.at(-1), 2);
  now = reply.at;
  deliver();
  assert.equal(chamber.time.leg.x, 2);
  assert.equal(chamber.time.leg.y, 3);
  now += 100;
  frame.run();
  const paused = chamber.crests.cursor;
  assert.ok(paused > 2 && paused < 3);
  chamber.transport.pause();
  now += 1000;
  chamber.transport.toggle();
  now += 10;
  frame.run();
  assert.equal(chamber.crests.cursor, paused, 'resume must hold the cursor during audio preroll');
  now += 50;
  frame.run();
  assert.ok(chamber.crests.cursor > paused);
  chamber.transport.pause();
  chamber.score.dispose();
});

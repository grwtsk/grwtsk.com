import assert from 'node:assert/strict';
import test from 'node:test';
import { createTransport, durationForGap } from '../src/chamber/score/transport.js';
import { finishAt } from '../src/chamber/score/predictor.js';

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + ' != ' + b);

function simulation(t) {
  const first = { base: 2, last: 257, points: [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 263] };
  const final = { last: finishAt, points: [827941, finishAt, 827987] };
  const attacks = [], cancelled = [], cache = new Map(), blocked = new Set();
  let now = 0, draw, tick, image, opens = 0;
  const lag = 0.05;
  const hooks = {
    requestAnimationFrame(fn) { draw = fn; return 1; },
    cancelAnimationFrame() { draw = undefined; },
    setInterval(fn) { tick = fn; return 2; },
    clearInterval() { tick = undefined; },
  };
  t.after(() => player.dispose());
  for (const [key, fn] of Object.entries(hooks)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
    globalThis[key] = fn;
  }
  const player = createTransport({
    wallNow: () => now,
    audio: {
      clock: () => now, heard: () => now - lag,
      open() { opens++; }, close() {}, hush() {},
      cancelFrom(at) { cancelled.push(at); },
      schedule(frame, duration, when, offset) {
        const note = { remaining: duration - offset };
        const playback = { notes: [note], when };
        attacks.push({ frame, duration, when, offset, end: when + note.remaining });
        return playback;
      },
    },
    score: {
      at(x) { return blocked.has(x) ? null : x > 827900 ? final : first; },
      enter() {}, dispose() {},
    },
    makeFrame(block, p, next) {
      if (blocked.has('frame:' + p)) return null;
      if (!cache.has(p)) cache.set(p, {
        p, next,
        voices: [p, next].map(prime => ({ prime, rank: prime % 88, level: 0.2, velocity: 0.7 })),
        phrasing: { timing: 0, tempo: 0, cents: [12, 7, -2, -3, 0] },
        trace: { p },
      });
      return cache.get(p);
    },
    onError(err) { throw err; },
    render(event, running, history, queue) {
      image = { ...event, running, history: [...history], queue: queue.map(e => e.frame.p) };
    },
  });
  player.ready();
  return {
    player, blocked, attacks, cancelled, cache, lag,
    advance(time) { now = time; tick?.(); draw?.(); },
    get view() { return image; }, get opens() { return opens; },
  };
}

test('paused selection cues exactly one spectral prime and never opens the audio device', async t => {
  const s = simulation(t);
  const { player } = s;
  assert.equal(player.mode, 'day');
  await player.selectPrime(11);
  assert.equal(player.mode, 'step');
  assert.equal(s.opens, 0);
  assert.equal(s.attacks.length, 0);
  assert.equal(s.view.frame.p, 11);
  const selected = s.view.frame;
  assert.equal(selected.trace, s.cache.get(11).trace);
  assert.equal(selected.phrasing, s.cache.get(11).phrasing);
  assert.equal(s.cache.get(11).voices.length, 2);
  assert.deepEqual(selected.voices.map(v => v.prime), [11]);
  assert.equal(selected.voices[0].velocity, 0.7);
  assert.ok(selected.voices[0].level > 0 && selected.voices[0].level <= 0.8);
  await player.nextPrime();
  assert.equal(s.view.frame.p, 13);
  await player.toggle();
  assert.equal(s.opens, 1);
  assert.deepEqual(s.attacks.map(a => a.frame.p), [13]);
  s.advance(50);
  assert.equal(s.view.progress, 1);
  assert.equal(s.view.running, true);
  s.advance(500);
  assert.equal(s.attacks.length, 1);
  assert.equal(s.view.frame.p, 13);
});

test('day handover preserves the audible boundary and queued solos advance one turn each', async t => {
  const s = simulation(t);
  const { player } = s;
  await player.toggle();
  s.advance(0.11);
  const { turn, progress } = s.view;
  assert.ok(progress > 0 && progress < 1);
  const old = s.attacks.length;
  assert.ok(old > 1);
  await player.selectPrime(11);
  await Promise.all([player.nextPrime(), player.nextPrime()]);
  assert.deepEqual(s.cancelled, [s.attacks[1].when]);
  const steps = s.attacks.slice(old);
  assert.deepEqual(steps.map(a => a.frame.p), [11, 13, 17]);
  close(steps[0].when, s.attacks[0].end);
  s.advance(steps[0].when + s.lag - 0.001);
  assert.equal(s.view.frame.p, 2);
  assert.equal(s.view.turn, turn);
  for (const [index, step] of steps.entries()) {
    if (index) close(step.when, steps[index - 1].end);
    s.advance(step.when + s.lag + 0.001);
    assert.equal(s.view.frame.p, step.frame.p);
    assert.equal(s.view.frame.voices.length, 1);
    close(s.view.turn, turn + index + 1);
    close(s.view.elapsed, 0.001);
    close(s.view.progress, 0.001 / step.duration);
  }
  assert.deepEqual(s.view.history.map(h => h.p), [11, 13]);
  s.advance(steps[2].end + s.lag + 1);
  const pausedAt = s.view.turn + s.view.progress;
  await player.followDay();
  s.advance(steps[2].end + s.lag + 1);
  assert.equal(player.mode, 'day');
  assert.equal(s.view.frame.voices.length, 2);
  close(s.view.turn + s.view.progress, pausedAt);
});

test('invalid requests preserve day playback and worker-dependent selections can be cancelled', async t => {
  const s = simulation(t);
  const { player } = s;
  await player.toggle();
  for (const p of [4, 7.1, '3', 1, finishAt + 1, NaN]) await assert.rejects(player.selectPrime(p), RangeError);
  assert.equal(player.mode, 'day');
  assert.equal(s.cancelled.length, 0);
  s.blocked.add(11);
  const delayed = player.selectPrime(11);
  player.pause();
  await assert.rejects(delayed, { name: 'AbortError' });
  s.blocked.clear();
  player.ready();
  assert.equal(player.mode, 'day');
  assert.equal(s.view.running, false);
  s.blocked.add('frame:11');
  const pending = player.selectPrime(11);
  const next = player.nextPrime();
  s.blocked.clear();
  player.ready();
  assert.equal((await pending).prime, 11);
  assert.equal((await next).prime, 13);
  s.blocked.add('frame:17');
  const stale = player.nextPrime();
  player.dispose();
  await assert.rejects(stale, { name: 'AbortError' });
});

test('the last selected prime uses the detector overlap and the next step wraps to 2', async t => {
  const s = simulation(t);
  await s.player.selectPrime(finishAt);
  assert.equal(s.view.frame.p, finishAt);
  assert.equal(s.view.frame.next, 2);
  assert.equal(s.cache.get(finishAt).next, 827987);
  await s.player.nextPrime();
  assert.equal(s.view.frame.p, 2);
  close(s.view.duration, durationForGap(1));
  await s.player.followDay();
  assert.equal(s.player.mode, 'day');
  assert.equal(s.view.frame.voices.length, 2);
});

test('a mid-step pause holds the camera through preroll and resumes the same sample', async t => {
  const s = simulation(t);
  await s.player.selectPrime(7);
  await s.player.toggle();
  s.advance(0.23);
  s.player.pause();
  const { turn, progress, duration } = s.view;
  assert.ok(progress > 0 && progress < 1);
  s.advance(1.4);
  await s.player.toggle();
  close(s.attacks[1].offset, progress * duration);
  close(s.view.turn, turn);
  close(s.view.progress, progress);
  s.advance(s.attacks[1].when + s.lag + 0.01);
  close(s.view.turn, turn);
  close(s.view.progress, progress + 0.01 / duration);
});

test('the FIFO bounds worker backlog and followDay cancels outstanding commands', async t => {
  const s = simulation(t);
  await s.player.selectPrime(2);
  s.blocked.add(3);
  const pending = Array.from({ length: 8 }, () => s.player.nextPrime());
  await assert.rejects(s.player.nextPrime(), /queue full/);
  await s.player.followDay();
  for (const request of pending) await assert.rejects(request, { name: 'AbortError' });
  assert.equal(s.player.mode, 'day');
  assert.equal(s.attacks.length, 0);
});

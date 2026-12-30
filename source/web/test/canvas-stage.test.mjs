import assert from 'node:assert/strict';
import test from 'node:test';
import { canvasStage } from '../src/components/canvas-stage.js';

test('the canvas coalesces frames, sleeps when hidden or idle and releases on abort', t => {
  const pending = new Map(), draws = [], times = [], attributes = new Map();
  const bounds = { width: 480.5, height: 320 };
  const canvas = {
    width: 300, height: 150,
    setAttribute: (key, value) => attributes.set(key, value),
    getBoundingClientRect: () => bounds,
  };
  const dark = new EventTarget(), reduced = new EventTarget();
  dark.matches = reduced.matches = false;
  const document = new EventTarget();
  document.createElement = tag => {
    assert.equal(tag, 'canvas');
    return canvas;
  };
  let next = 0, resize, observed, redraw, disposed = 0;
  const environment = {
    document, devicePixelRatio: 3,
    matchMedia: query => query.includes('dark') ? dark : reduced,
    requestAnimationFrame(fn) { pending.set(next, fn); return next++; },
    cancelAnimationFrame: id => pending.delete(id),
    ResizeObserver: class {
      constructor(fn) { resize = fn; }
      observe(el) { observed = el; }
      disconnect() { observed = null; }
    },
  };
  for (const [key, value] of Object.entries(environment)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }

  const lifetime = new AbortController();
  const stage = canvasStage({
    signal: lifetime.signal, label: 'Tree',
    setup(element, invalidate) {
      assert.equal(element, canvas);
      assert.equal(redraw, undefined);
      redraw = invalidate;
      return {
        draw(state, time) { draws.push(state); times.push(time); return !state.reduced; },
        dispose() { disposed++; },
      };
    },
  });
  assert.equal(stage, canvas);
  assert.equal(observed, canvas);
  assert.deepEqual(Object.fromEntries(attributes), { role: 'img', 'aria-label': 'Tree' });

  function tick(time) {
    assert.equal(pending.size, 1);
    const [[id, frame]] = pending;
    pending.delete(id);
    frame(time);
  }
  redraw();
  resize();
  tick(0);
  tick(16);
  tick(510);
  assert.deepEqual(draws[0], { ...bounds, ratio: 2, dark: false, reduced: false, delta: 0 });
  assert.deepEqual(draws.map(frame => frame.delta), [0, 0.016, 0.1]);
  assert.deepEqual(times, [0, 0.016, 0.51]);
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  redraw();
  assert.equal(pending.size, 0);
  document.hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  tick(3000);
  assert.equal(draws.at(-1).delta, 0);

  reduced.matches = true;
  reduced.dispatchEvent(new Event('change'));
  tick(3016);
  assert.equal(pending.size, 0);
  dark.matches = true;
  dark.dispatchEvent(new Event('change'));
  tick(4000);
  assert.deepEqual(draws.at(-1), { ...bounds, ratio: 2, dark: true, reduced: true, delta: 0 });
  bounds.width = 0;
  resize();
  tick(5000);
  assert.equal(draws.length, 6);
  assert.equal(pending.size, 0);

  bounds.width = 800;
  resize();
  assert.equal(pending.size, 1);
  lifetime.abort();
  redraw();
  resize();
  reduced.dispatchEvent(new Event('change'));
  assert.equal(disposed, 1);
  assert.equal(observed, null);
  assert.equal(pending.size, 0);
  assert.deepEqual([canvas.width, canvas.height], [0, 0]);
});

test('the stage skips busy frames before layout and integrates time since the last accepted frame', t => {
  let paint, layouts = 0, resets = 0, finished = 0, request, busy = false;
  const frames = [], decisions = [];
  const canvas = {
    setAttribute() {},
    getBoundingClientRect() { layouts++; return { width: 640, height: 360 }; },
  };
  const document = Object.assign(new EventTarget(), { createElement: () => canvas });
  const env = {
    document, matchMedia: () => Object.assign(new EventTarget(), { matches: false }),
    requestAnimationFrame(fn) { paint = fn; return 1; }, cancelAnimationFrame() {},
    ResizeObserver: class { observe() {} disconnect() {} },
  };
  for (const [key, value] of Object.entries(env)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }
  const lifetime = new AbortController();
  canvasStage({
    signal: lifetime.signal, label: 'Paced',
    cadence: {
      accept(time, force, blocked) {
        decisions.push([time, force, blocked]);
        return force || !blocked;
      },
      finish(cost) { assert.ok(cost >= 0); finished++; },
      reset() { resets++; },
    },
    setup(_, invalidate) {
      request = invalidate;
      return { busy: () => busy, draw(frame) { frames.push(frame); return true; }, dispose() {} };
    },
  });
  paint(0);
  busy = true;
  request();
  paint(16);
  assert.equal(layouts, 1);
  assert.equal(finished, 1);
  busy = false;
  paint(32);
  busy = true;
  request(true);
  paint(162);
  assert.deepEqual(decisions, [[0, true, false], [16, false, true], [32, false, false], [162, true, true]]);
  assert.deepEqual(frames.map(f => [f.elapsed, f.delta]), [[0, 0], [0.032, 0.032], [0.13, 0.1]]);
  assert.equal(finished, 3);
  lifetime.abort();
  assert.equal(resets, 1);
});

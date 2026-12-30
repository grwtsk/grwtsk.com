import assert from 'node:assert/strict';
import test from 'node:test';
import { createCadence } from '../src/colonization/cadence.js';

const near = (a, b, tol = 1e-8) => assert.ok(Math.abs(a - b) < tol, `${a} differs from ${b}`);

function simulate(clock, hz, work, count, start = 0) {
  const kept = [];
  for (let i = 0; i < count; i++) {
    if (clock.accept(start + i * 1000 / hz)) {
      clock.finish(work);
      kept.push(i);
    }
  }
  return kept;
}

test('the WASM gate selects uniform whole display slots and measures delivered FPS separately', () => {
  for (const [hz, work, stride] of [[60, 7, 1], [120, 13, 2], [90, 23, 3], [144, 25, 4], [120, 1000 / 120, 1]]) {
    const clock = createCadence();
    assert.equal(clock.wasm, true);
    const kept = simulate(clock, hz, work, 160);
    for (let i = kept.length - 12; i < kept.length; i++) assert.equal(kept[i] - kept[i - 1], stride);
    assert.ok(clock.ready);
    near(clock.hz, hz);
    near(clock.fps, hz / stride);
    near(clock.budget, stride * 1000 / hz);
    near(clock.load, work / clock.budget);
    near(clock.delivered, hz / stride);
    near(clock.windowMs, 16 * clock.budget);
  }
});

test('a CPU-bound startup can observe the faster underlying refresh on an empty slot', () => {
  const c = createCadence();
  for (let t = 0; t < 2500;) {
    if (c.accept(t)) {
      c.finish(19);
      t += 3 * 1000 / 120; // First rAF free after the paint.
    } else t += 1000 / 120;
  }
  assert.ok(c.ready);
  near(c.hz, 120);
  near(c.fps, 40);
  near(c.delivered, 40);
});

test('GPU backpressure drops opportunities before work, then recovers without self-throttling', () => {
  const c = createCadence();
  let last = -Infinity;
  for (let i = 0; i < 180; i++) {
    const busy = i - last < 3;
    const keep = c.accept(i * 1000 / 120, false, busy);
    assert.equal(keep, !busy);
    if (keep) {
      last = i;
      c.finish(2);
    }
  }
  near(c.hz, 120);
  near(c.fps, 40);
  near(c.delivered, 40);
  assert.equal(c.accept(1500, false, true), false);
  assert.equal(c.accept(1501, true, true), true);
  c.finish(2);
  simulate(c, 120, 2, 180, 1500 + 1000 / 120);
  near(c.fps, 120);
  near(c.delivered, 120);
});

test('one stall cannot lower the target, a sustained heavier load can, and there is no catch-up burst', () => {
  const c = createCadence();
  simulate(c, 60, 5, 90);
  assert.equal(c.accept(1500), true);
  c.finish(350);
  assert.equal(c.accept(1850), true);
  c.finish(5);
  near(c.hz, 60);
  near(c.fps, 60);
  assert.ok(c.delivered < 60);
  simulate(c, 60, 27, 90, 1850 + 1000 / 60);
  near(c.fps, 30);
  near(c.delivered, 30);
  const late = 3600;
  assert.ok(c.accept(late));
  c.finish(27);
  assert.equal(c.accept(late + 1000 / 60), false);
  assert.ok(c.accept(late + 1000 / 60, true));
  c.finish(27);
  simulate(c, 60, 6, 90, late + 2000 / 60);
  near(c.fps, 60);
  near(c.delivered, 60);
});

test('rounded timestamps and a change of refresh rate keep the display estimate responsive', () => {
  const c = createCadence();
  for (let i = 0; i < 180; i++) {
    if (c.accept(Math.round(i * 10000 / 120) / 10)) c.finish(12);
  }
  near(c.hz, 120, 0.1);
  near(c.fps, 60, 0.1);
  simulate(c, 60, 5, 120, 1500);
  near(c.hz, 60);
  near(c.fps, 60);
  simulate(c, 120, 5, 120, 3500);
  near(c.hz, 120);
  near(c.fps, 120);
});

test('forced redraws and frozen, invalid or reset clocks never manufacture samples', () => {
  const c = createCadence();
  assert.equal(c.accept(0, false, true), false);
  assert.equal(c.accept(10), true);
  c.finish(1);
  for (let i = 0; i < 100; i++) {
    assert.equal(c.accept(10), true);
    c.finish(200);
  }
  assert.equal(c.ready, false);
  assert.equal(c.delivered, 0);
  assert.equal(c.accept(NaN), false);
  simulate(c, 120, 4, 90, 10 + 1000 / 120);
  near(c.fps, 120);
  const { hz, fps, delivered, windowMs, load } = c;
  for (let i = 0; i < 30; i++) {
    assert.equal(c.accept(760), true);
    c.finish(700);
  }
  for (const [key, value] of Object.entries({ hz, fps, delivered, windowMs, load })) near(c[key], value);
  assert.equal(c.accept(2), true);
  assert.equal(c.ready, false);
  assert.equal(c.windowMs, 0);
  simulate(c, 60, 5, 80, 10);
  c.reset();
  assert.equal(c.ready, false);
  assert.equal(c.delivered, 0);
  assert.ok(c.accept(500000));
});

test('a host that forbids WebAssembly receives the same frame decisions', t => {
  const wasm = createCadence();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'WebAssembly');
  t.after(() => Object.defineProperty(globalThis, 'WebAssembly', descriptor));
  Object.defineProperty(globalThis, 'WebAssembly', { value: undefined, configurable: true });
  const fallback = createCadence();
  assert.equal(fallback.wasm, false);
  const run = clock => simulate(clock, 120, 20, 180);
  assert.deepEqual(run(fallback), run(wasm));
  near(fallback.fps, wasm.fps);
});

test('repeated callback timestamps preserve calibration from actual submissions', () => {
  const c = createCadence();
  for (let frame = 0; frame < 10; frame++) {
    const time = 1000 * frame / 60;
    if (c.accept(time)) c.finish(7);
    if (c.accept(time)) c.finish(100);
  }
  assert.ok(c.ready);
  near(c.load, 7 * 60 / 1000);
  near(c.fps, 60);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { createCadence } from '../src/colonization/cadence.js';
import { mediumClock } from '../src/colonization/drive.js';
import { fluidStep, lightSpeed } from '../src/colonization/dynamics.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} differs from ${b}`);

test('the same medium distance fits each sustainable frame as paint cost changes', () => {
  const cadence = createCadence();
  const hz = 120;
  let slot = 0;
  for (const [cost, fps] of [[4, 120], [12, 60], [27, 30], [4, 120]]) {
    for (let i = 0; i < 180; i++) {
      if (cadence.accept(1000 * slot++ / hz)) cadence.finish(cost);
    }
    assert.ok(cadence.ready);
    const clock = mediumClock(cadence, 1 / fps);
    near(clock.fps, fps);
    near(clock.rate, fps * fluidStep);
    near(clock.delta, fluidStep);
    near(clock.c / fps, lightSpeed * fluidStep);
  }
});

test('the medium clock caps long frames without deriving any steering force', () => {
  for (const delivered of [0, 30, 60, 120]) {
    const cadence = { hz: 120, fps: 60, calibration: 1, delivered };
    const clock = seconds => mediumClock(cadence, seconds);
    near(clock(30).delta, 0.1);
    near(clock(0).delta, 0);
    near(clock(1 / 60).delta, fluidStep);
    assert.ok(!('capacity' in clock(1 / 60)));
  }
});

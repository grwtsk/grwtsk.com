import assert from 'node:assert/strict';
import test from 'node:test';
import { createCadence } from '../src/colonization/cadence.js';
import { createDrive, mediumClock } from '../src/colonization/drive.js';
import { fluidStep, lightSpeed, referenceTime } from '../src/colonization/dynamics.js';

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
    near(clock.capacity, 1);
  }
});

test('warmup, backpressure and recovery cap drive at the delivered refresh slot', () => {
  const cadence = { hz: 120, fps: 60, calibration: 0, delivered: 0 };
  const clock = (seconds = 1 / 60) => mediumClock(cadence, seconds);
  near(clock().capacity, 0);
  cadence.delivered = 60;
  cadence.calibration = 0.5;
  near(clock().capacity, 0.5);
  cadence.calibration = 1;
  cadence.delivered = 30;
  near(clock().capacity, 0.5);
  cadence.delivered = 40;
  near(clock().capacity, 2 / 3);
  cadence.delivered = 59.95;
  near(clock().capacity, 1);
  cadence.delivered = 120;
  near(clock().capacity, 1);
  near(clock(30).delta, 0.1);
  near(clock(0).delta, 0);
  near(clock().delta, fluidStep);
});

test('signed drive integrates through a ceiling and reversal independently of subdivision', () => {
  for (const steps of [1, 5, 120]) {
    const drive = createDrive();
    function interval(seconds, sign, capacity) {
      drive.set(sign);
      let travel = 0;
      for (let i = 0; i < steps; i++) travel += drive.advance(seconds / steps, capacity).travel;
      near(drive.advance(0).speed, sign * capacity);
      return travel;
    }
    // Triangular ramp to half speed, then a plateau, all in medium seconds.
    near(interval(referenceTime, 1, 0.5), 3 * referenceTime / 8);
    near(interval(referenceTime, 1, 1), 7 * referenceTime / 8);
    near(interval(2 * referenceTime, -1, 1), 0);
    near(interval(referenceTime, -1, 0.5), -5 * referenceTime / 8);
    drive.reset();
    assert.deepEqual(drive.advance(2), { speed: 0, travel: 0 });
  }
});

test('coasting uses live viscous decay and integrates only to the stopping threshold', () => {
  let tau = referenceTime;
  const drive = createDrive(() => tau);
  drive.set(-1);
  drive.advance(referenceTime);
  drive.set(0);
  const coast = drive.advance(tau);
  near(coast.speed, -Math.exp(-1));
  near(coast.travel, -tau * (1 - Math.exp(-1)));
  tau *= 2;
  const rest = drive.advance(20 * tau);
  near(rest.speed, 0);
  near(rest.travel, tau * (coast.speed + 1e-5));
  assert.deepEqual(drive.advance(1), { speed: 0, travel: 0 });
});

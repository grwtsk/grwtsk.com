import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { lightSpeed, referenceTime } from '../src/colonization/dynamics.js';
import { mediumClock } from '../src/colonization/drive.js';
import { frameCamera, orbit } from '../src/colonization/camera.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} differs from ${b}`);

function controls(pointerType = 'mouse', releaseTime, onPause) {
  const doc = Object.assign(new EventTarget(), { defaultView: new EventTarget() });
  const canvas = Object.assign(new EventTarget(), {
    clientWidth: 800, clientHeight: 600, ownerDocument: doc, setPointerCapture() {},
  });
  const life = new AbortController();
  const advance = orbit(canvas, life.signal, () => {}, 100, { releaseTime, onPause });
  const event = (type, props) => canvas.dispatchEvent(Object.assign(new Event(type), props));
  function pointer(type, seconds, clientX, clientY = 210, coalesced, pointerId = 4) {
    const sample = Object.assign(new Event(type), {
      pointerType, pointerId, isPrimary: pointerId === 4, button: 0, clientX, clientY,
    });
    if (coalesced) sample.getCoalescedEvents = () => coalesced;
    Object.defineProperty(sample, 'timeStamp', { value: 1000 * (1 + seconds) });
    canvas.dispatchEvent(sample);
  }
  function tick(delta, reduced = false, medium) {
    const { camera, scale, time, moving, angularVelocity, orbitFraction, running } = advance({ width: 800, height: 600, delta, reduced, medium });
    const position = camera.position.clone();
    return { position, yaw: Math.atan2(position.x, position.z), scale, time, moving, angularVelocity, orbitFraction, running };
  }
  return { event, tick, pointer, doc,
    second: (type, seconds, x, y) => pointer(type, seconds, x, y, undefined, 7),
    third: (type, seconds, x, y) => pointer(type, seconds, x, y, undefined, 9),
    press: key => event('keydown', { key }), release: key => event('keyup', { key }) };
}

test('growth advances without an idle orbit and holds the vortex during drag, pause and reduced motion', () => {
  const { tick, press, pointer } = controls();
  const start = tick(0);
  const mature = tick(60);
  assert.ok(mature.running && mature.time > start.time);
  assert.deepEqual(mature.position, start.position);
  near(Math.hypot(...mature.angularVelocity), 0);
  pointer('pointerdown', 60, 360);
  assert.equal(tick(0.1).running, false);
  pointer('pointerup', 60.1, 360);
  assert.ok(tick(0.1).running);
  press(' ');
  assert.equal(tick(1).running, false);
  press(' ');
  assert.equal(tick(1, true).running, false);
  const resumed = tick(60);
  assert.ok(resumed.running);
  assert.deepEqual(resumed.position, start.position);
  near(Math.hypot(...resumed.angularVelocity), 0);
});

test('the camera holds the maximum 3.6× magnification in landscape and portrait', () => {
  const camera = new PerspectiveCamera();
  for (const [width, height] of [[1440, 820], [390, 740], [800, 800]]) {
    frameCamera(camera, width, height, 0, 0);
    const z = 1 / camera.position.length();
    const tangent = new Vector3(Math.sqrt(1 - z * z), 0, z).project(camera);
    near(width * tangent.x, 3.6 * Math.min(0.77 * height, 0.72 * width));
  }
});

test('the camera frame crosses both poles continuously and closes after a full turn', () => {
  const camera = new PerspectiveCamera();
  const frame = tilt => frameCamera(camera, 800, 600, 0.7, tilt);
  const scale = frame(0), start = camera.matrixWorld.clone();
  for (const pole of [Math.PI / 2, -Math.PI / 2]) {
    for (const tilt of [pole - 1e-5, pole, pole + 1e-5]) {
      near(frame(tilt), scale);
      near(camera.position.length(), 5.8);
      const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      near(right.distanceTo(new Vector3().setFromMatrixColumn(start, 0)), 0);
      const forward = camera.getWorldDirection(new Vector3());
      near(forward.dot(camera.position), -5.8);
      near(camera.position.y, 5.8 * Math.sin(tilt));
    }
    frame(4 * pole);
    camera.matrixWorld.elements.forEach((x, i) => near(x, start.elements[i]));
  }
});

test('wheel and keyboard cannot change the fixed zoom, including during replay', () => {
  const { event, tick, press } = controls();
  const { scale } = tick(0);
  near(scale, 0.5 * 3.6 * 0.77 * 600 * Math.sqrt(1 - 1 / 5.8 ** 2));
  press(' ');
  for (const key of ['-', '=', '+']) {
    press(key);
    assert.equal(tick(0.2).moving, false);
    assert.equal(tick(1).scale, scale);
  }
  for (const deltaY of [1200, -1200]) {
    event('wheel', { deltaY, deltaMode: 0 });
    assert.equal(tick(0.5).scale, scale);
  }
  press('r');
  assert.equal(tick(1.5).scale, scale);
  assert.equal(tick(6).scale, scale);
  assert.equal(tick(0, true).scale, scale);
});

test('drag, release and keyboard orbit integrate equally at 30 and 120 Hz', () => {
  function run(hz) {
    const { pointer, tick, press, release } = controls();
    function advance(seconds, move) {
      let frame;
      for (let i = 1; i <= Math.round(hz * seconds); i++) {
        move?.(i / hz);
        frame = tick(1 / hz);
      }
      return frame;
    }
    const start = tick(0);
    pointer('pointerdown', 0, 360);
    const dragged = advance(0.1, t => pointer('pointermove', t, 360 - 600 * t, 210 + 250 * t));
    near(dragged.time, start.time);
    pointer('pointerup', 0.1, 300, 235);
    near(tick(0).position.distanceTo(dragged.position), 0);
    const coast = advance(0.1);
    assert.ok(coast.yaw > dragged.yaw);
    assert.ok(coast.time > dragged.time);
    press('ArrowUp');
    press('ArrowRight');
    const tilted = advance(0.1);
    near(tilted.scale, start.scale);
    assert.ok(tilted.position.y > coast.position.y);
    const held = advance(1);
    release('ArrowUp');
    release('ArrowRight');
    return [dragged, coast, tilted, held, advance(0.1)];
  }
  const slow = run(30), fast = run(120);
  slow.forEach((a, i) => {
    near(a.position.distanceTo(fast[i].position), 0);
    near(a.orbitFraction, fast[i].orbitFraction);
    near(a.scale, fast[i].scale);
    near(a.time, fast[i].time);
  });
});

test('the integrated turn through saturation and release is independent of paint rate', () => {
  const tau = 0.24;
  for (const hz of [2, 30, 120]) {
    const { tick, press, release } = controls('mouse', () => tau);
    const start = tick(0), rate = lightSpeed / start.position.length();
    press('ArrowRight');
    const almost = tick(0);
    near(almost.yaw, start.yaw);
    near(almost.orbitFraction, 0);
    function halfSecond() {
      let frame;
      for (let i = 0; i < hz / 2; i++) frame = tick(1 / hz);
      return frame;
    }
    // The missing area under the cap is a triangle over one crossing time.
    const saturated = halfSecond();
    assert.equal(saturated.orbitFraction, 1);
    near(saturated.yaw - start.yaw, rate * (0.5 - referenceTime / 2));
    release('ArrowRight');
    const coast = halfSecond();
    near(coast.orbitFraction, Math.exp(-0.5 / tau));
    near(coast.yaw - saturated.yaw, rate * tau * (1 - Math.exp(-0.5 / tau)));
  }
});

test('mouse and touch match the arrow acceleration and release curve at the same speed', () => {
  for (const type of ['mouse', 'touch']) {
    let tau = 0.24;
    const drag = controls(type, () => tau), keys = controls('mouse', () => tau);
    for (const c of [drag, keys]) { c.press(' '); c.tick(0); }
    keys.press('ArrowRight');
    // Half a turn per 600 CSS pixels at the same orbital speed as the arrows.
    const rate = lightSpeed / keys.tick(0).position.length();
    const x = t => 400 - t * rate * 600 / Math.PI;
    drag.pointer('pointerdown', 0, x(0));
    let speed = rate * (1 - Math.exp(-0.5 / 0.32));
    for (let i = 1; i <= 60; i++) {
      if (i <= 30) drag.pointer('pointermove', i / 60, x(i / 60));
      if (i === 31) {
        drag.pointer('pointerup', 0.5, x(0.5));
        keys.release('ArrowRight');
      }
      if (i === 46) tau /= 2;
      const pointer = drag.tick(1 / 60), keyboard = keys.tick(1 / 60);
      near(pointer.yaw, keyboard.yaw);
      near(pointer.angularVelocity[1], keyboard.angularVelocity[1]);
      if (i > 30) {
        const next = speed * Math.exp(-1 / (60 * tau));
        near(pointer.angularVelocity[1], (speed - next) * tau * 60);
        speed = next;
      }
    }
  }
});

test('release momentum follows the speed and final direction of the drag', () => {
  function coast(steps, reverse = false) {
    const { tick, press, pointer } = controls();
    press(' ');
    tick(0);
    pointer('pointerdown', 0, 400);
    let end;
    for (let i = 1; i <= steps; i++) {
      const fraction = i / steps;
      const progress = reverse ? Math.min(fraction, 1 - fraction) : fraction;
      pointer('pointermove', i / 60, 400 - 60 * progress);
      end = tick(1 / 60);
    }
    pointer('pointerup', steps / 60, reverse ? 400 : 340);
    return tick(0.25).yaw - end.yaw;
  }
  const slow = coast(48), fast = coast(12);
  assert.ok(fast > slow && slow > 0);
  assert.ok(coast(48, true) < 0);
});

test('a touch flick entirely between paints still drives motion after lift', () => {
  const { tick, press, pointer } = controls('touch');
  press(' ');
  const start = tick(0);
  pointer('pointerdown', 0, 400);
  pointer('pointermove', 0.01, 390);
  pointer('pointerup', 0.012, 390);
  // Browsers release capture automatically after a successful lift.
  pointer('lostpointercapture', 0.012, 390);
  const first = tick(1 / 60);
  assert.ok(first.moving && first.yaw > start.yaw);
  assert.ok(tick(1 / 60).yaw > first.yaw);
});

test('a zero-time redraw cannot consume a pending flick before its first step', () => {
  function flick(redraw) {
    const { tick, pointer } = controls('touch');
    const start = tick(0);
    pointer('pointerdown', 0, 400);
    pointer('pointermove', 0.01, 390);
    if (redraw) assert.deepEqual(tick(0).position, start.position);
    pointer('pointerup', 0.012, 390);
    const frame = tick(1 / 60);
    assert.ok(frame.yaw > start.yaw);
    return frame.position;
  }
  near(flick(true).distanceTo(flick(false)), 0);
});

test('coalescing a reversal preserves its timestamped path and momentum on both axes', () => {
  const path = [[0.01, 382, 217], [0.01, 380, 220], [0.03, 395, 200]];
  const samples = path.map(([s, clientX, clientY]) => ({ timeStamp: 1000 * (1 + s), clientX, clientY }));
  function run(batched) {
    const { tick, press, pointer } = controls();
    press(' ');
    tick(0);
    pointer('pointerdown', 0, 400);
    if (batched) pointer('pointermove', ...path.at(-1), samples);
    else for (const point of path) pointer('pointermove', ...point);
    const drag = tick(0.03);
    pointer('pointerup', 0.04, 410, 195);
    return [drag, tick(0.1), tick(0.4)];
  }
  assert.deepEqual(run(true), run(false));
});

test('stationary, cancelled and reduced-motion drags leave no release momentum', () => {
  for (const mode of ['stationary', 'pointercancel', 'lostpointercapture', 'reduced']) {
    const { tick, press, pointer } = controls('touch');
    const reduced = mode === 'reduced';
    press(' ');
    const start = tick(0, reduced);
    pointer('pointerdown', 0, 400);
    pointer('pointermove', 0.05, 370, 225);
    let end = tick(0.05, reduced);
    assert.ok(end.position.distanceTo(start.position) > 0);
    const hold = mode === 'stationary' ? 3 : 0;
    if (hold) end = tick(hold);
    pointer(hold || reduced ? 'pointerup' : mode, 0.05 + hold, 370, 225);
    const after = tick(0.1, reduced);
    near(after.position.distanceTo(end.position), 0);
    assert.equal(after.moving, false);
  }
});

test('a lift between paints counts the elapsed part of the glide only once', () => {
  function glide(delay) {
    const { press, tick, pointer } = controls();
    press(' ');
    tick(0);
    pointer('pointerdown', 0, 400);
    pointer('pointermove', 0.05, 350);
    tick(0.05);
    pointer('pointerup', 0.05 + delay, 350);
    return tick(0.02);
  }
  const now = glide(0), later = glide(0.012);
  near(now.yaw, later.yaw);
  near(now.angularVelocity[1], later.angularVelocity[1]);
});

test('a new stroke after a stationary hold cannot revive old momentum', () => {
  const { press, tick, pointer } = controls();
  press(' ');
  tick(0);
  pointer('pointerdown', 0, 400);
  pointer('pointermove', 0.1, 250);
  tick(0.1);
  const stopped = tick(3);
  pointer('pointermove', 3.12, 251);
  const resumed = tick(0.02);
  assert.ok(resumed.yaw < stopped.yaw);
  assert.ok(stopped.yaw - resumed.yaw < Math.PI / 600);
});

test('each held arrow accelerates through a full turn and eases to rest after release', () => {
  for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
    const { tick, press, release } = controls();
    press(' ');
    const start = tick(0);
    const direction = key === 'ArrowLeft' || key === 'ArrowDown' ? -1 : 1;
    const vertical = key === 'ArrowUp' || key === 'ArrowDown';
    const axis = vertical ? new Vector3(-Math.cos(start.yaw), 0, Math.sin(start.yaw)) : new Vector3(0, 1, 0);
    axis.multiplyScalar(direction);
    let angle = 0;
    const speed = () => {
      const { angularVelocity, time, position } = tick(1 / 60);
      near(time, start.time);
      const rate = new Vector3(...angularVelocity).dot(axis);
      angle += rate / 60;
      near(position.distanceTo(start.position.clone().applyAxisAngle(axis, angle)), 0);
      return rate;
    };
    press(key);
    const first = speed(), second = speed();
    assert.ok(first > 0 && second > first);
    for (let i = 2; i < 600; i++) assert.ok(speed() > 0);
    assert.ok(angle > 2 * Math.PI);
    const held = speed();
    release(key);
    const coast = speed(), slower = speed();
    assert.ok(held > coast && coast > slower && slower > 0);
    assert.equal(tick(10).moving, false);
  }
});

test('opposing keys cancel, repeats have no effect and focus loss or pause clears held keys', () => {
  const { tick, event, press, release } = controls();
  press(' ');
  const start = tick(0);
  press('ArrowLeft');
  press('ArrowRight');
  near(tick(0.1).position.distanceTo(start.position), 0);
  release('ArrowLeft');
  const other = controls();
  other.press(' ');
  other.press('ArrowRight');
  for (let i = 0; i < 12; i++) {
    event('keydown', { key: 'ArrowRight', repeat: true });
    near(tick(0.05).position.distanceTo(other.tick(0.05).position), 0);
  }
  event('blur');
  assert.equal(tick(10).moving, false);
  press(' ');
  press('ArrowUp');
  tick(0.1);
  press(' ');
  assert.equal(tick(0.1).moving, false);
});

test('manual moves wake an idle frame and settle while growth stays paused', () => {
  const { tick, press, release } = controls();
  press(' ');
  const start = tick(0);
  assert.equal(start.moving, false);
  press('ArrowRight');
  const pending = tick(0);
  assert.equal(pending.moving, true);
  near(pending.position.distanceTo(start.position), 0);
  near(pending.scale, start.scale);
  const partial = tick(0.05);
  release('ArrowRight');
  const end = tick(10);
  assert.ok(start.yaw < partial.yaw && partial.yaw < end.yaw);
  near(partial.scale, start.scale);
  near(end.time, start.time);
  near(end.scale, start.scale);
  assert.equal(end.moving, false);
  press('ArrowLeft');
  release('ArrowLeft');
  assert.ok(tick(1).yaw < end.yaw, 'a tap between frames should still turn');
  const resting = tick(1, true);
  press('ArrowLeft');
  const direct = tick(0.1, true);
  assert.ok(direct.yaw < resting.yaw);
  release('ArrowLeft');
  const reduced = tick(0.1, true);
  assert.equal(reduced.moving, false);
  near(reduced.yaw, direct.yaw);
  near(reduced.time, 100);
  assert.deepEqual(tick(2, true), reduced);
});

test('rewind pauses in place, crosses its turning point continuously and never loops', () => {
  const { tick, event, press } = controls();
  near(tick(0).time, 74);
  const mature = tick(12);
  near(mature.time, 100);
  event('dblclick');
  near(tick(0).time, mature.time);
  near(tick(0.75).time, 50);
  press(' ');
  near(tick(4).time, 50);
  press(' ');
  near(tick(0.75).time, 0);
  assert.ok(tick(0.01).time > 0);
  near(tick(11.99).time, 100);
  near(tick(40).time, 100);
  press('r');
  near(tick(1.5 + 6).time, 50);
});

test('arrows reach the local light speed without exceeding it on either axis', () => {
  for (const fps of [30, 60, 120]) for (const mode of ['vertical', 'horizontal', 'diagonal']) {
    const { tick, press } = controls();
    const medium = mediumClock({ hz: 120, fps, delivered: fps, calibration: 1 }, 1 / fps);
    let frame = tick(0, false, medium), speed;
    const radius = frame.position.length();
    if (mode !== 'horizontal') press('ArrowUp');
    if (mode !== 'vertical') press('ArrowRight');
    for (let i = 1; i <= fps; i++) {
      const last = frame.position;
      frame = tick(medium.delta, false, medium);
      speed = medium.rate * radius * Math.hypot(...frame.angularVelocity);
      near(frame.orbitFraction, Math.min(1, i * medium.delta / referenceTime));
      assert.ok(speed <= medium.c + 1e-10);
      assert.ok(last.distanceTo(frame.position) <= medium.c / fps + 1e-10);
    }
    near(speed, medium.c);
    assert.equal(tick(0, false, medium).orbitFraction, 1);
  }
});

test('the camera and contraction share the delivered frame ceiling and recover together', () => {
  const { tick, press } = controls();
  const radius = tick(0).position.length();
  press('ArrowRight');
  for (const delivered of [30, 60, 30]) {
    const medium = mediumClock({ hz: 120, fps: 60, delivered, calibration: 1 }, 1 / delivered);
    let frame;
    for (let i = 0; i < 8; i++) frame = tick(medium.delta, false, medium);
    near(frame.orbitFraction, delivered / 60);
    near(radius * frame.angularVelocity[1], lightSpeed * frame.orbitFraction);
  }
});

test('a long event batch, equal timestamps and overlapping controls cannot exceed the speed limit', () => {
  const { tick, press, pointer } = controls();
  const dt = 1 / 120, radius = tick(0).position.length();
  pointer('pointerdown', 0, 400);
  pointer('pointermove', 0.5, -1200, 1210);
  pointer('pointermove', 0.5, -3200, 3210);
  pointer('pointerup', 0.5, -3200, 3210);
  press('ArrowRight');
  press('ArrowUp');
  const flick = tick(dt);
  near(radius * Math.hypot(...flick.angularVelocity), lightSpeed * dt / (2 * referenceTime));
  near(flick.orbitFraction, dt / referenceTime);
  for (let i = 0; i < 80; i++) {
    const frame = tick(dt);
    assert.ok(radius * Math.hypot(...frame.angularVelocity) <= lightSpeed + 1e-10);
    near(frame.orbitFraction, Math.min(1, (i + 2) * dt / referenceTime));
  }
});

test('Shift reverses the drive through rest and releasing it restores forward acceleration', () => {
  const { tick, press, release, event } = controls();
  const speed = () => tick(1 / 60).angularVelocity[1];
  press('ArrowRight');
  tick(2);
  const before = speed();
  event('keydown', { key: 'Shift', code: 'ShiftLeft' });
  speed();
  const braking = speed();
  assert.ok(before > braking && braking > 0);
  event('keydown', { key: 'Shift', code: 'ShiftRight' });
  event('keyup', { key: 'Shift', code: 'ShiftLeft' });
  tick(2);
  const reverse = speed();
  assert.ok(reverse < 0);
  event('keyup', { key: 'Shift', code: 'ShiftRight' });
  speed();
  const restoring = speed();
  assert.ok(reverse < restoring && restoring < 0);
  tick(2);
  assert.ok(speed() > 0);
  release('ArrowRight');
  press('Shift');
  assert.ok(speed() > 0, 'Shift alone does not reverse a coast');
  event('blur');
  press('ArrowRight');
  assert.ok(speed() > 0);
});

test('Shift applies to pointer motion and brief arrow taps even if released before paint', () => {
  for (const reduced of [false, true]) {
    const { tick, press, release, pointer, event } = controls();
    const start = tick(0, reduced);
    event('keydown', { key: 'ArrowRight', shiftKey: true });
    release('Shift');
    release('ArrowRight');
    const tapped = tick(0.1, reduced);
    assert.ok(tapped.yaw < start.yaw);
    if (reduced) near(start.yaw - tapped.yaw, 0.05);
    press('Shift');
    pointer('pointerdown', 0, 400);
    pointer('pointermove', 0.1, 370, 235);
    release('Shift');
    const inverted = tick(0.1, reduced);
    assert.ok(inverted.yaw < tapped.yaw && inverted.position.y < tapped.position.y);
    pointer('pointermove', 0.6, 220, 360);
    const forward = tick(0.5, reduced);
    assert.ok(forward.yaw > inverted.yaw && forward.position.y > inverted.position.y);
  }
});

test('Space discards unpainted drag samples, held keys and coast without changing the pose', () => {
  const { tick, press, release, event, pointer } = controls();
  pointer('pointerdown', 0, 400);
  pointer('pointermove', 0.1, 320);
  const last = tick(0.1);
  near(last.orbitFraction, 0);
  pointer('pointermove', 0.2, 160);
  press('ArrowUp');
  press(' ');
  event('keydown', { key: ' ', repeat: true });
  pointer('pointerup', 0.3, 100);
  release('ArrowUp');
  const paused = tick(2);
  assert.equal(paused.time, last.time);
  assert.equal(paused.orbitFraction, 0);
  assert.deepEqual(paused.position, last.position);
  assert.equal(paused.moving, false);
  near(Math.hypot(...paused.angularVelocity), 0);
  press('ArrowLeft');
  const inspected = tick(0.3);
  assert.ok(inspected.yaw < paused.yaw);
  press(' ');
  event('keydown', { key: 'ArrowLeft', repeat: true });
  const resumed = tick(0.1);
  assert.ok(resumed.running && resumed.time > last.time);
  assert.equal(resumed.orbitFraction, 0);
  assert.deepEqual(resumed.position, inspected.position);
  near(Math.hypot(...resumed.angularVelocity), 0);
});

test('sphere motion follows the speed at the end of the frame, including reversal and coast', () => {
  for (const hz of [30, 120]) {
    let tau = 0.08;
    const { tick, press, release } = controls('mouse', () => tau);
    const dt = 1 / hz;
    const sample = () => tick(dt).orbitFraction;
    assert.equal(tick(0).orbitFraction, 0);
    press('ArrowUp');
    press('ArrowLeft');
    for (let i = 1; i <= hz; i++) near(sample(), Math.min(1, i * dt / referenceTime));
    assert.equal(tick(0).orbitFraction, 1);
    press('Shift');
    // The drive reverses immediately but the sphere first expands to rest.
    near(tick(referenceTime / 2).orbitFraction, 0.5);
    near(tick(referenceTime / 2).orbitFraction, 0);
    near(tick(referenceTime / 2).orbitFraction, 0.5);
    release('ArrowUp');
    release('ArrowLeft');
    release('Shift');
    near(tick(0.08).orbitFraction, 0.5 * Math.exp(-1));
    tau *= 2;
    near(tick(0.08).orbitFraction, 0.5 * Math.exp(-1.5));
    press(' ');
    assert.equal(sample(), 0);
    press('ArrowRight');
    assert.equal(sample(), 0, 'inspecting a paused scene keeps its resting radius');
    press(' ');
    assert.equal(sample(), 0);
    press('ArrowDown');
    assert.equal(tick(dt, true).orbitFraction, 0);
  }
});

for (const type of ['mouse', 'touch', 'pen']) test(type + ' freezes playback and the drive until release', () => {
  const changes = [];
  const { tick, pointer, press } = controls(type, () => 0.2, (...args) => changes.push(args));
  press('ArrowRight');
  const start = tick(referenceTime);
  assert.ok(start.orbitFraction > 0);
  pointer('pointerdown', 0, 400);
  const still = tick(1);
  assert.equal(still.running, false);
  assert.equal(still.time, start.time);
  assert.equal(still.orbitFraction, start.orbitFraction);
  assert.deepEqual(still.position, start.position);
  assert.equal(still.moving, false);
  pointer('pointermove', 1.1, 360, 240);
  const orbit = tick(0.1);
  assert.notDeepEqual(orbit.position, still.position);
  assert.equal(orbit.time, start.time);
  assert.equal(orbit.orbitFraction, start.orbitFraction);
  pointer('pointerup', 1.1, 360, 240);
  pointer('lostpointercapture', 1.1, 360, 240);
  const again = tick(0.1);
  assert.ok(again.running && again.time > start.time);
  assert.ok(again.orbitFraction < start.orbitFraction);
  assert.deepEqual(changes, [[true, true], [false, true]]);
});

test('two fingers match the arrow ramp, heading, ceiling and reversal while held', () => {
  for (const [dx, dy, keys] of [
    [15, 0, ['ArrowRight']], [-80, 0, ['ArrowLeft']],
    [0, -30, ['ArrowUp']], [0, 15, ['ArrowDown']], [20, -20, ['ArrowRight', 'ArrowUp']],
  ]) {
    const touch = controls('touch'), keyboard = controls();
    touch.pointer('pointerdown', 0, 240, 340);
    touch.second('pointerdown', 0, 450, 200);
    touch.pointer('pointermove', 0.01, 240 + dx, 340 + dy);
    touch.second('pointermove', 0.01, 450 + dx, 200 + dy);
    for (const key of keys) keyboard.press(key);
    for (let i = 0; i < 30; i++) {
      if (i === 10) for (const input of [touch, keyboard]) input.press('Shift');
      const medium = { capacity: i < 7 ? 0.5 : 1 };
      const frame = touch.tick(1 / 60, false, medium);
      assert.deepEqual(frame, keyboard.tick(1 / 60, false, medium));
      if (i === 6) near(frame.orbitFraction, 0.5);
      if (i === 29) near(frame.orbitFraction, 1);
    }
  }
});

test('a third finger matches Shift through braking, reversal and return to forward drive', () => {
  for (const fromRest of [false, true]) {
    const pauses = [];
    const t = controls('touch', undefined, value => pauses.push(value)), k = controls();
    t.pointer('pointerdown', 0, 140, 220);
    t.second('pointerdown', 0, 310, 380);
    k.press('ArrowRight');
    k.press('ArrowUp');
    const compare = dt => {
      const frame = t.tick(dt);
      assert.deepEqual(frame, k.tick(dt));
      return frame;
    };
    function invert() {
      t.third('pointerdown', 0.1, 730, 35);
      k.press('Shift');
    }
    if (fromRest) invert();
    t.pointer('pointermove', 0.11, 160, 200);
    t.second('pointermove', 0.11, 330, 360);
    if (!fromRest) {
      const forward = compare(referenceTime);
      invert();
      assert.deepEqual(compare(0).position, forward.position);
      assert.equal(compare(referenceTime).orbitFraction, 0);
    }
    t.third('pointermove', 0.3, 30, 480);
    assert.ok(compare(referenceTime).angularVelocity[1] < 0);
    t.third('pointerup', 0.4, 30, 480);
    k.release('Shift');
    assert.equal(compare(referenceTime).orbitFraction, 0);
    assert.ok(compare(referenceTime).angularVelocity[1] > 0);
    assert.deepEqual(pauses, [true, false]);
  }
});

test('any lift or cancellation returns three fingers to two without changing the heading', () => {
  for (const lift of ['pointer', 'second', 'third']) {
    for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      const t = controls('touch'), k = controls();
      t.pointer('pointerdown', 0, 210, 350);
      t.second('pointerdown', 0, 425, 190);
      t.pointer('pointermove', 0.01, 170, 350);
      t.third('pointerdown', 0.02, 701, 555);
      k.press('ArrowLeft');
      k.press('Shift');
      assert.deepEqual(t.tick(referenceTime), k.tick(referenceTime));
      t[lift](end, 0.1, 0, 0);
      t[lift]('lostpointercapture', 0.1, 0, 0);
      k.release('Shift');
      for (let i = 0; i < 15; i++) {
        const medium = { capacity: 0.75 };
        assert.deepEqual(t.tick(1 / 60, false, medium), k.tick(1 / 60, false, medium));
      }
      const [a, b] = ['pointer', 'second', 'third'].filter(key => key !== lift);
      t[a]('pointerup', 0.4, 0, 0);
      assert.equal(t.tick(0.1).running, false);
      t[b]('pointercancel', 0.5, 0, 0);
      assert.ok(t.tick(0.1).running);
    }
  }
});

test('the third finger alone cannot steer, override Space or leave inversion latched after blur', () => {
  const t = controls('touch');
  t.pointer('pointerdown', 0, 250);
  t.second('pointerdown', 0, 400);
  t.third('pointerdown', 0, 600);
  t.third('pointermove', 0.1, 200);
  assert.equal(t.tick(0.1).orbitFraction, 0);
  t.press(' ');
  t.second('pointermove', 0.2, 500);
  assert.equal(t.tick(0.1).running, false);
  t.event('blur');
  t.press(' ');
  t.press('ArrowRight');
  assert.ok(t.tick(referenceTime).angularVelocity[1] > 0);
});

test('four fingers and Space share the same stop and resume from rest', () => {
  const changes = [];
  const t = controls('touch', undefined, (...args) => changes.push(args)), k = controls();
  function down() {
    t.pointer('pointerdown', 0, 100);
    t.second('pointerdown', 0, 200);
    t.third('pointerdown', 0, 300);
  }
  function fourth() {
    t.pointer('pointerdown', 0.2, 400, 210, undefined, 10);
  }
  function lift() {
    for (const id of [7, 10, 4, 9]) {
      t.pointer('pointerup', 0.25, 380, 265, undefined, id);
      t.pointer('lostpointercapture', 0.25, 380, 265, undefined, id);
      assert.deepEqual(t.tick(0.01), k.tick(0.01));
    }
  }
  down();
  t.second('pointermove', 0.1, 280);
  k.press('ArrowRight');
  k.press('Shift');
  const driving = t.tick(1);
  assert.equal(driving.orbitFraction, 1);
  assert.deepEqual(driving, k.tick(1));
  fourth();
  k.press(' ');
  const stopped = t.tick(1);
  assert.deepEqual(stopped, k.tick(1));
  assert.deepEqual(stopped.position, driving.position);
  assert.equal(stopped.orbitFraction, 0);
  assert.equal(stopped.moving, false);
  lift();
  assert.deepEqual(t.tick(1), k.tick(1));
  down();
  fourth();
  k.press(' ');
  assert.deepEqual(t.tick(0.01), k.tick(0.01));
  lift();
  assert.deepEqual(changes, [[true, true], [false, true], [true, false], [false, false]]);
  const resumed = t.tick(0.1);
  assert.ok(resumed.running && resumed.time > stopped.time);
  assert.equal(resumed.orbitFraction, 0);
  assert.deepEqual(resumed.position, driving.position);
});

test('a four-finger tap toggles only once through extra contacts, cancellation and focus loss', () => {
  for (const reset of ['pointercancel', 'lostpointercapture', 'blur']) {
    const t = controls('touch');
    const send = (type, id) => t.pointer(type, 0, 50 * id, 210, undefined, id);
    const down = () => [4, 7, 9, 10].forEach(id => send('pointerdown', id));
    t.press(' ');
    down();
    const resumed = t.tick(0.1);
    assert.ok(resumed.running);
    send('pointerdown', 11);
    send('pointerup', 11);
    send('pointerup', 9);
    send('pointerdown', 12);
    for (const id of [10, 4, 7]) {
      send('pointercancel', id);
      t.pointer('pointermove', 0.1, 90, 100, undefined, 12);
      const frame = t.tick(0.1);
      assert.ok(frame.running);
      assert.deepEqual(frame.position, resumed.position);
      assert.equal(frame.orbitFraction, 0);
    }
    if (reset === 'blur') t.event('blur');
    else send(reset, 12);
    down();
    for (const id of [10, 9, 7, 4]) send('pointerup', id);
    assert.equal(t.tick(0.1).running, false);
    t.press(' ');
    assert.ok(t.tick(0.1).running);
  }
});

test('three touches and a pen cannot toggle a Space pause', () => {
  const t = controls('touch');
  for (const paused of [false, true]) {
    if (paused) t.press(' ');
    t.pointer('pointerdown', 0, 100);
    t.second('pointerdown', 0, 200);
    t.third('pointerdown', 0, 300);
    t.event('pointerdown', { pointerId: 10, pointerType: 'pen', isPrimary: true, button: 0 });
    t.event('pointerup', { pointerId: 10 });
    t.third('pointerup', 0.1, 300);
    t.second('pointerup', 0.1, 200);
    t.pointer('pointerup', 0.1, 100);
    assert.equal(t.tick(0.1).running, !paused);
  }
});

test('the midpoint steers without a jump on placement or a drive impulse during a pinch', () => {
  const { pointer, second, tick } = controls('touch');
  pointer('pointerdown', 0, 400);
  pointer('pointermove', 0.1, 320);
  const viewed = tick(0.1);
  second('pointerdown', 0.2, 160);
  const ready = tick(0.1);
  assert.ok(ready.running);
  assert.deepEqual(ready.position, viewed.position);
  pointer('pointermove', 0.3, 370);
  second('pointermove', 0.3, 110);
  const pinch = tick(0.1);
  assert.equal(pinch.orbitFraction, 0);
  assert.deepEqual(pinch.position, ready.position);
  second('pointermove', 0.4, 130);
  const turn = tick(referenceTime);
  assert.equal(turn.orbitFraction, 1);
  assert.ok(turn.yaw > ready.yaw);
});

test('lifting either finger freezes the drive and hands orbit to the remaining finger', () => {
  for (const primaryFirst of [true, false]) {
    const changes = [];
    const { tick, pointer, second } = controls('touch', undefined, value => changes.push(value));
    const [lift, stay] = primaryFirst ? [pointer, second] : [second, pointer];
    const x = primaryFirst ? 240 : 440;
    pointer('pointerdown', 0, 400);
    second('pointerdown', 0.1, 200);
    pointer('pointermove', 0.2, 440);
    second('pointermove', 0.2, 240);
    const fast = tick(referenceTime);
    lift('pointerup', 0.3, 680 - x);
    lift('lostpointercapture', 0.3, 680 - x);
    const still = tick(0.2);
    assert.equal(still.running, false);
    assert.deepEqual(still.position, fast.position);
    assert.equal(still.orbitFraction, 1);
    stay('pointermove', 0.5, x, 260);
    const orbit = tick(0.2);
    assert.ok(orbit.position.y > still.position.y);
    near(orbit.yaw, still.yaw);
    assert.equal(orbit.time, fast.time);
    stay('pointerup', 0.6, x, 260);
    const resumed = tick(0.1);
    assert.ok(resumed.running && resumed.time > still.time);
    near(resumed.orbitFraction, Math.exp(-0.1 / referenceTime));
    assert.deepEqual(changes, [true, false, true, false]);
  }
});

test('cancellation and focus loss clear the two-finger gesture without a stuck pause', () => {
  for (const end of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur', 'hidden']) {
    const { tick, pointer, second, event, doc } = controls('touch');
    pointer('pointerdown', 0, 400);
    second('pointerdown', 0, 200);
    assert.ok(tick(0.01).running);
    if (end === 'hidden') {
      doc.hidden = true;
      doc.dispatchEvent(new Event('visibilitychange'));
    } else if (end === 'blur') event('blur');
    else {
      pointer(end, 0.05, 400);
      assert.equal(tick(0.1).running, false);
      second(end, 0.1, 200);
    }
    second('lostpointercapture', 0.1, 200);
    assert.ok(tick(0.1).running);
    assert.equal(tick(0.1).orbitFraction, 0);
  }
});

test('Space, reduced motion and mixed pointers cannot engage the two-finger drive', () => {
  for (const mode of ['Space', 'reduced', 'mixed']) {
    const { press, pointer, second, event, tick } = controls('touch');
    if (mode === 'Space') press(' ');
    const reduced = mode === 'reduced';
    const start = tick(0, reduced);
    pointer('pointerdown', 0, 400);
    if (mode === 'mixed') event('pointerdown', {
      pointerType: 'mouse', pointerId: 7, isPrimary: true, button: 0, clientX: 200, clientY: 210,
    });
    else second('pointerdown', 0, 200);
    pointer('pointermove', 0.1, 450);
    const frame = tick(0.2, reduced);
    assert.equal(frame.running, false);
    assert.deepEqual(frame.position, start.position);
    assert.equal(frame.orbitFraction, 0);
    second('pointerup', 0.2, 200);
    pointer('pointerup', 0.2, 450);
    assert.equal(tick(0.1, reduced).running, mode === 'mixed');
  }
});

test('a tap between paints resumes immediately and never clears a Space pause', () => {
  const changes = [];
  const { press, pointer, tick } = controls('touch', undefined, value => changes.push(value));
  pointer('pointerdown', 0, 400);
  pointer('pointerup', 0.001, 400);
  assert.deepEqual(changes, [true, false]);
  assert.ok(tick(0.02).running);
  pointer('pointerdown', 1, 400);
  press(' ');
  pointer('pointerup', 1.2, 400);
  assert.equal(tick(0.1).running, false);
  pointer('pointerdown', 2, 400);
  pointer('pointerup', 2.1, 400);
  assert.equal(tick(0.1).running, false);
  press(' ');
  assert.ok(tick(0.1).running);
});

test('dragging and coasting move only the camera, then arrows can accelerate again', () => {
  const { tick, pointer, press } = controls('mouse', () => 0.08);
  const start = tick(0);
  pointer('pointerdown', 0, 400);
  pointer('pointermove', 0.1, 100);
  const swipe = tick(0.1);
  assert.ok(swipe.yaw > start.yaw);
  assert.equal(swipe.orbitFraction, 0);
  const still = tick(4);
  assert.equal(still.moving, false);
  assert.equal(still.time, start.time);
  assert.equal(still.orbitFraction, 0);
  pointer('pointermove', 4.2, 100, 240);
  const tilted = tick(0.1);
  pointer('pointerup', 4.2, 100, 240);
  const coast = tick(0.08);
  assert.ok(coast.running && coast.position.y > tilted.position.y);
  assert.equal(coast.orbitFraction, 0);
  near(Math.hypot(...coast.angularVelocity), 0);
  press('ArrowRight');
  assert.equal(tick(referenceTime).orbitFraction, 1);
});

test('only primary clicks pause, and interruptions cannot strand playback', () => {
  for (const end of ['pointercancel', 'lostpointercapture', 'blur', 'pointerup']) {
    const changes = [];
    const { event, pointer, tick, press } = controls('mouse', undefined, v => changes.push(v));
    for (const button of [1, 2]) {
      event('pointerdown', { pointerId: 5, pointerType: 'mouse', button, isPrimary: true });
      assert.ok(tick(0).running);
    }
    pointer('pointerdown', 0, 400);
    assert.equal(tick(0).running, false);
    pointer(end, 0.01, 900);
    pointer('lostpointercapture', 0.01, 900);
    assert.ok(tick(0.1).running);
    assert.deepEqual(changes, [true, false]);
    press(' ');
    pointer('pointerdown', 1, 400);
    pointer('pointerup', 1.1, 400);
    assert.equal(tick(0.1).running, false);
    assert.deepEqual(changes, [true, false, true]);
  }
});

test('losing focus, hiding the page and Space discard a saturated drive and its momentum', () => {
  for (const stop of ['blur', 'window', 'hidden', 'Space']) {
    const { tick, press, event, doc } = controls();
    press('ArrowRight');
    const atLimit = tick(referenceTime);
    assert.equal(atLimit.orbitFraction, 1);
    if (stop === 'blur') event('blur');
    if (stop === 'window') doc.defaultView.dispatchEvent(new Event('blur'));
    if (stop === 'hidden') {
      doc.hidden = true;
      doc.dispatchEvent(new Event('visibilitychange'));
      doc.hidden = false;
    }
    if (stop === 'Space') press(' ');
    const stopped = tick(0.05);
    assert.equal(stopped.orbitFraction, 0);
    assert.deepEqual(stopped.position, atLimit.position);
    near(Math.hypot(...stopped.angularVelocity), 0);
    if (stop === 'Space') press(' ');
    assert.equal(tick(1).orbitFraction, 0);
    press('ArrowLeft');
    near(tick(1).orbitFraction, 1);
  }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { frameCamera, orbit } from '../src/colonization/camera.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} differs from ${b}`);

function controls() {
  const canvas = Object.assign(new EventTarget(), {
    clientWidth: 800, clientHeight: 600, setPointerCapture() {},
  });
  const life = new AbortController();
  const advance = orbit(canvas, life.signal, () => {}, 100);
  const event = (type, props) => canvas.dispatchEvent(Object.assign(new Event(type), props));
  function tick(delta, reduced = false) {
    const { camera, scale, time, moving, angularVelocity } = advance({ width: 800, height: 600, delta, reduced });
    const position = camera.position.clone();
    return { position, yaw: Math.atan2(position.x, position.z), scale, time, moving, angularVelocity };
  }
  return { event, tick, press: key => event('keydown', { key }), release: key => event('keyup', { key }) };
}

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
    const { event, tick, press, release } = controls();
    function advance(seconds) {
      let frame;
      for (let i = 0; i < Math.round(hz * seconds); i++) frame = tick(1 / hz);
      return frame;
    }
    const start = tick(0);
    event('pointerdown', { isPrimary: true, button: 0, clientX: 360, clientY: 210, pointerId: 4 });
    event('pointermove', { clientX: 300, clientY: 235, pointerId: 4 });
    const dragged = advance(0.1);
    near(dragged.time, start.time);
    event('pointerup', { pointerId: 4 });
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
    near(a.scale, fast[i].scale);
    near(a.time, fast[i].time);
  });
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

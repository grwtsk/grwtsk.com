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
    const { camera, scale, time, moving } = advance({ width: 800, height: 600, delta, reduced });
    const position = camera.position.clone();
    return { position, yaw: Math.atan2(position.x, position.z), scale, time, moving };
  }
  return { event, tick, press: key => event('keydown', { key }) };
}

test('the tangent silhouette reserves annotation space in landscape and portrait', () => {
  const camera = new PerspectiveCamera();
  for (const [width, height] of [[1440, 820], [390, 740], [800, 800]]) {
    frameCamera(camera, width, height, 0, 0, 1);
    const z = 1 / camera.position.length();
    const tangent = new Vector3(Math.sqrt(1 - z * z), 0, z).project(camera);
    near(width * tangent.x, Math.min(0.77 * height, 0.72 * width));
  }
});

test('drag, release, keyboard and zoom integrate equally at 30 and 120 Hz', () => {
  function run(hz) {
    const { event, tick, press } = controls();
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
    event('wheel', { deltaY: -100, deltaMode: 0 });
    press('ArrowUp');
    press('+');
    const zoomed = advance(0.1);
    assert.ok(zoomed.scale > coast.scale);
    assert.ok(zoomed.position.y > coast.position.y);
    return [dragged, coast, zoomed, advance(1)];
  }
  const slow = run(30), fast = run(120);
  slow.forEach((a, i) => {
    near(a.position.distanceTo(fast[i].position), 0);
    near(a.scale, fast[i].scale);
    near(a.time, fast[i].time);
  });
});

test('manual moves wake an idle frame and settle while growth stays paused', () => {
  const { tick, press } = controls();
  press(' ');
  const start = tick(0);
  assert.equal(start.moving, false);
  press('ArrowRight');
  press('+');
  const pending = tick(0);
  assert.equal(pending.moving, true);
  near(pending.position.distanceTo(start.position), 0);
  near(pending.scale, start.scale);
  const partial = tick(0.05);
  const end = tick(1);
  assert.ok(start.yaw < partial.yaw && partial.yaw < end.yaw);
  assert.ok(start.scale < partial.scale && partial.scale < end.scale);
  near(end.time, start.time);
  near(end.scale, start.scale * 1.1);
  assert.equal(end.moving, false);
  press('ArrowLeft');
  const reduced = tick(0, true);
  assert.equal(reduced.moving, false);
  near(reduced.yaw, start.yaw);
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

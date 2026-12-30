import assert from 'node:assert/strict';
import test from 'node:test';
import { frameGraph, gpuFence } from '../src/colonization/pipeline.js';
import { gestureReader } from '../src/colonization/gestures.js';

test('a frame evaluates shared dependencies once and omits branches with no consumer', () => {
  let ticks = 0, sound = 0;
  const run = frameGraph({
    time() { ticks++; },
    optics(_, read) { read('time'); },
    audio(_, read) { read('time'); sound++; },
    submit(frame, read) {
      if (frame.sound) read('audio');
      read('optics');
      return frame.id;
    },
  }, 'submit');
  assert.equal(run({ id: 1, sound: false }), 1);
  assert.deepEqual([ticks, sound], [1, 0]);
  assert.equal(run({ id: 2, sound: true }), 2);
  assert.deepEqual([ticks, sound], [2, 1]);
  const invalid = frameGraph({ a: (_, read) => read('b'), b: (_, read) => read('a') }, 'a');
  assert.throws(() => invalid({}), /Circular frame/);
});

test('GPU load uses one zero-time poll and frees fences on completion, replacement and disposal', () => {
  let id = 0, status = 1;
  const released = [];
  const gate = gpuFence({
    SYNC_GPU_COMMANDS_COMPLETE: 2, TIMEOUT_EXPIRED: 1,
    fenceSync(type, flags) {
      assert.deepEqual([type, flags], [2, 0]);
      return ++id;
    },
    clientWaitSync(sync, flags, time) {
      assert.deepEqual([sync, flags, time], [id, 0, 0]);
      return status;
    },
    deleteSync: sync => released.push(sync),
  });
  assert.equal(gate.busy(), false);
  gate.submit();
  assert.ok(gate.busy());
  assert.deepEqual(released, []);
  status = 0;
  assert.equal(gate.busy(), false);
  gate.submit();
  gate.submit();
  gate.clear();
  gate.clear();
  assert.deepEqual(released, [1, 2, 3]);
  assert.equal(gpuFence().busy(), false);
});

test('only a trusted selection can enter memory and a stroke teaches each change once', () => {
  const learned = [];
  const renderer = {
    visible: () => [{ x: 72, y: 40, node: 3 }, { x: 29, y: 40, node: 9 }, { x: 99, y: 40, node: 4 }],
    pick: (x, y) => y === 40 ? x : undefined,
  };
  const gesture = gestureReader(renderer, node => learned.push(node));
  const send = options => gesture({ isTrusted: true, ...options }, 100, 80, 20);
  const key = { type: 'keydown', key: 'ArrowRight' };
  for (const update of [{ isTrusted: false }, { repeat: true }, { altKey: true }, { key: ' ' }, { key: 'R' }])
    send({ ...key, ...update });
  const pointer = {
    currentTarget: { getBoundingClientRect: () => ({ left: 12, top: 10 }) },
    type: 'pointermove', clientX: 19, clientY: 50, pointerId: 1, button: 0, buttons: 1, isPrimary: true,
  };
  send(pointer);
  send({ ...pointer, type: 'pointerdown', isTrusted: false });
  assert.deepEqual(learned, []);
  send(key);
  send({ ...key, shiftKey: true });
  send({ ...pointer, type: 'pointerdown' });
  send(pointer);
  send({ ...pointer, pointerId: 2, clientX: 20 });
  send({ ...pointer, clientX: 20 });
  send({ ...pointer, type: 'pointercancel' });
  send(pointer);
  assert.deepEqual(learned, [3, 9, 7, 8]);
});

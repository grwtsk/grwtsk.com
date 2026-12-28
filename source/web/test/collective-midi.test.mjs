import assert from 'node:assert/strict';
import test from 'node:test';
import { midiOnsets } from '../scripts/midi.mjs';

const end = [0, 0xff, 0x2f, 0];
function chunk(type, data) {
  const header = Buffer.alloc(8);
  header.write(type);
  header.writeUInt32BE(data.length, 4);
  return Buffer.concat([header, Buffer.from(data)]);
}
function file(format, ...tracks) {
  return Buffer.concat([
    chunk('MThd', [0, format, 0, tracks.length, 0, 120]),
    ...tracks.map(track => chunk('MTrk', track)),
  ]);
}

test('type 0 reads running status, silence, SysEx and channel event lengths', () => {
  const input = file(0, [
    0, 0xc0, 5, 0, 6, 0, 0xd0, 10, 0, 0xe0, 0, 64,
    0, 0xf0, 2, 1, 0xf7, 0, 0xf7, 1, 2,
    0, 0x99, 38, 127, 0, 40, 80, // percussion
    0x81, 0x70, 0x90, 50, 80, 0, 51, 90,
    60, 50, 0, 60, 51, 5, 0, 0x80, 51, 64, ...end,
  ]);
  assert.deepEqual(midiOnsets(input), [
    { seconds: 1, velocities: new Map([[50, 80], [51, 90]]) },
    { seconds: 1.5, velocities: new Map([[51, 5]]) },
  ]);
});

test('type 1 merges velocities at each tick and integrates tempo from every track', () => {
  const input = file(1,
    [0, 0x90, 42, 80, 120, 42, 60, 120, 43, 100, ...end],
    [60, 0xff, 0x51, 3, 0x0f, 0x42, 0x40, // one second per quarter
      60, 0x91, 42, 95, 0, 46, 30, ...end],
    [120, 0xff, 0x51, 3, 0x03, 0xd0, 0x90, ...end]); // quarter second
  assert.deepEqual(midiOnsets(input), [
    { seconds: 0, velocities: new Map([[42, 80]]) },
    { seconds: 0.75, velocities: new Map([[42, 155], [46, 30]]) },
    { seconds: 1, velocities: new Map([[43, 100]]) },
  ]);
  assert.deepEqual(midiOnsets(file(0, end)), []);
});

test('rejects unsupported timing, formats, incorrect track counts and truncated chunks', () => {
  for (const division of [0, 0xe728]) {
    const input = file(0, end);
    input.writeUInt16BE(division, 12);
    assert.throws(() => midiOnsets(input), /metrical/);
  }
  assert.throws(() => midiOnsets(file(2, end)), /type 0 or 1/);
  assert.throws(() => midiOnsets(file(0, end, end)), /type 0 or 1/);
  assert.throws(() => midiOnsets(file(1, end, end).subarray(0, 26)), /track count/);
  assert.throws(() => midiOnsets(file(0, end).subarray(0, -1)), /Truncated/);
  assert.throws(() => midiOnsets(file(1, [0, 0x90, 42], end)), /Truncated/);
});

test('rejects invalid event data and never carries running status across boundaries', () => {
  for (const boundary of [[0xff, 1, 0], [0xf0, 1, 0xf7], [0xf7, 0]]) {
    const input = file(0, [0, 0x90, 37, 12, 0, ...boundary, 0, 38, 31, ...end]);
    assert.throws(() => midiOnsets(input), /status/);
  }
  assert.throws(() => midiOnsets(file(1, [0, 0x90, 37, 2, ...end], [0, 47, 2, ...end])), /status/);
  assert.throws(() => midiOnsets(file(0, [0, 0x90, 37, 0x80, ...end])), /data byte/);
  assert.throws(() => midiOnsets(file(0, [0x80, 0x80, 0x80, 0x80, ...end])), /variable length/);
  assert.throws(() => midiOnsets(file(0, [0, 0xff, 0x51, 3, 0, 0, 0, ...end])), /tempo/);
  assert.throws(() => midiOnsets(file(0, [0, 0xff, 1, 9, ...end])), /payload/);
  assert.throws(() => midiOnsets(file(0, [0, 0xc0, 42])), /track end/);
});

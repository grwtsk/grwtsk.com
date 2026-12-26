import assert from 'node:assert/strict';
import test from 'node:test';
import { keyLevels, measure } from '../src/chamber/meter.js';
import { strikes } from '../src/chamber/piano.js';

function buffer(...channels) {
  return {
    length: channels[0].length, sampleRate: 8000,
    numberOfChannels: channels.length,
    getChannelData: i => channels[i],
  };
}

const voice = {
  root: 69, rate: 1, bends: [], offset: 0, level: 0.5,
  remaining: 1, attack: 0.01, release: 0.1,
};
const sum = levels => levels.reduce((a, b) => a + b, 0);
function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`);
}

test('a single read caches stereo power, including a short final window', () => {
  const left = new Float32Array(225).fill(1, 0, 100).fill(0.5, 200);
  const right = Float32Array.from(left, x => -x);
  const audio = buffer(left, right);
  const original = left.slice();
  const meter = measure(audio);
  assert.deepEqual(left, original);
  assert.deepEqual([...meter.power], [1, 0, 0.25]);
  audio.getChannelData = () => assert.fail('a scheduled recording was read twice');
  assert.equal(measure(audio), meter);
  close(keyLevels([{ ...voice, meter }], 1 / 80)[48], 0.125);
  close(sum(keyLevels([{ ...voice, meter }], audio.length / audio.sampleRate)), 0);
});

test('the dial follows the scheduled gain through attack, sustain, release and silence', () => {
  const notes = [voice];
  for (const [time, power] of [[-1, 0], [0, 0], [0.005, 0.0625], [0.01, 0.25],
    [0.9, 0.25], [0.95, 0.0625], [1, 0], [4, 0]]) {
    const levels = keyLevels(notes, time);
    assert.equal(levels.length, 88);
    close(levels[48], power);
    close(sum(levels), power);
  }
  // A seek inside the release leaves only a short triangular envelope.
  const tail = [{ ...voice, remaining: 0.009, release: 0.009 }];
  close(sum(keyLevels(tail, 0.003)), 0.25);
  close(sum(keyLevels(tail, 0.006)), 0.0625);
});

test('unisons add power and fractional pitches cross the A0/C8 seam in either direction', () => {
  const high = { ...voice, root: 108, rate: 2 ** (0.25 / 12) };
  const low = { ...voice, root: 21, rate: 2 ** (-0.25 / 12) };
  const levels = keyLevels([high, high, low], 0.2);
  close(levels[87], 0.25 * 1.75);
  close(levels[0], 0.25 * 1.25);
  close(sum(levels), 0.75);
});

test('integrated rate bends select the matching recording time and pitch', () => {
  // Over [0, 0.2] rate rises from 1 to 2. At 0.3 s it has fallen to
  // 1.5, consuming 0.3 + 0.175 seconds of the source.
  const samples = new Float32Array(12 * 8000).fill(0.5, 8.45 * 8000, 8.5 * 8000);
  const note = {
    ...voice, meter: measure(buffer(samples)), sampleOffset: 8,
    bends: [{ time: 0.2, rate: 2 }, { time: 0.4, rate: 1 }],
  };
  const levels = keyLevels([note], 0.3);
  const fraction = 12 * Math.log2(1.5) - 7;
  close(levels[55], 0.0625 * (1 - fraction));
  close(levels[56], 0.0625 * fraction);
  close(sum(levels), 0.0625);
  close(sum(keyLevels([{ ...note, sampleOffset: 0 }], 0.3)), 0);
  close(sum(keyLevels([note], 0.45)), 0);
});

test('resuming mid-bend matches a continuous strike for piano and fallback offsets', () => {
  const frame = {
    voices: [{ root: 65, rate: 1.02, layer: 2, level: 0.5 }],
    phrasing: { cents: [22, -16, 8, -3, 0] },
  };
  const samples = Float32Array.from({ length: 12 * 8000 }, (_, i) => i / 96000);
  const meter = measure(buffer(samples));
  for (const field of ['position', 'offset']) {
    function note(t) {
      const [strike] = strikes(frame, 1, t);
      return { ...strike, meter, sampleOffset: strike[field] };
    }
    const before = keyLevels([note(0)], 0.77);
    const resumed = keyLevels([note(0.33)], 0.44);
    assert.ok(sum(resumed) > 0);
    for (const [i, value] of before.entries()) close(resumed[i], value);
  }
});

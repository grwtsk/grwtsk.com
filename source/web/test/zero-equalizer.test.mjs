import assert from 'node:assert/strict';
import test from 'node:test';
import { createBandPredictor } from '../src/chamber/audio/microphone.js';
import { createZeroEqualizer, zeroFilter } from '../src/chamber/memory/zero-equalizer.js';
import { createCrests } from '../src/chamber/score/crests.js';

const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-12, `${x} vs ${y}`);

test('the frozen multiplier commutes with signed heights and inverts both signs', () => {
  const modes = [{ gain: 2.7 }, { gain: 0.7 }, { gain: 1.4 }];
  const filter = zeroFilter(modes);
  modes[0].gain = 0;
  const heights = [14.1347, 21.022, 21.022];
  for (const sign of [-1, 1]) {
    const H = v => v.map((x, i) => sign * heights[i] * x);
    const input = Float64Array.of(0.3, -1.1, 0.5);
    const result = filter.apply(input);
    close(result[0], 0.81);
    H(result).forEach((x, i) => close(x, filter.apply(H(input))[i]));
    filter.invert(result).forEach((x, i) => close(x, input[i]));
  }
  assert.throws(() => filter.invert([1]), RangeError);
  for (const gain of [0, -1, Infinity, NaN, Number.MIN_VALUE])
    assert.throws(() => zeroFilter([{ gain }]), RangeError);
});

// Two interior occurrences in one broad microphone band and one pitch.
// Align their test heights to exact bins of the synthetic 48 kHz analyser.
const binHz = 48000 / 4096;
const height = (bin) => 14 + 100 * Math.log(bin * binHz / 70) / Math.log(8000 / 70);
const rows = [
  [1, 14, 0.2, 0],
  [21, height(36), 0.7, 1],
  [32, height(42), 0.5, 1],
  [80, 114, 0.3, 2],
];

function instrument() {
  const predict = createBandPredictor(48000, 4096);
  const profile = {};
  const chamber = {
    ink: {},
    time: { running: true, muted: false, leg: {} },
    synth: { playing: true, audio: { currentTime: 0 }, notes: [0, 2, 4, 7] },
    windowProfile: profile,
    microphone: {
      sample: () => predict.ambient,
      forecast: predict.predict,
      atFrequency: predict.atFrequency,
    },
  };
  chamber.crests = createCrests(chamber);
  const eq = createZeroEqualizer(chamber);
  function select(selection) {
    profile.frame = { samples: Float64Array.from(selection.flat()) };
    profile.Z = selection.map(row => row[1]);
    profile.active = selection.map((_, i) => i);
    profile.weights = Float64Array.from(selection, row => row[2]);
  }
  select(rows);
  function play(bin, time, db = -52) {
    const spectrum = new Float32Array(2048).fill(-Infinity);
    if (bin) spectrum[bin] = db;
    chamber.synth.audio.currentTime = time;
    predict.observe(spectrum, time);
    eq.step();
    return eq.frame;
  }
  return { chamber, eq, profile, play, select };
}

test('same-band tones equalize individual zeros before the shared audio and wave projections', () => {
  const { chamber, eq, profile, play } = instrument();
  const raw = structuredClone(profile);
  const channel = chamber.crests.channel;
  const dry = channel(3);
  const a = play(36, 0, -76);
  assert.ok(a.modes[1].gain > a.modes[2].gain);
  assert.equal(a.modes[1].band, a.modes[2].band);
  assert.notEqual(channel(3, true, eq.weights).re, dry.re);
  const power = (i, weights) => weights[i] ** 2 * (0.55 - 0.45 * Math.cos(profile.Z[i] * Math.log(34)));
  const sum = w => power(1, w) + power(2, w);
  close(a.pitchGains[1] ** 2, sum(a.weights) / sum(raw.weights));
  assert.equal(a.pitchGains[3], 1);
  assert.deepEqual(eq.forecast(0.12), a.ambient.bands);
  const b = play(42, 0.3, -76);
  assert.ok(b.modes[1].gain < b.modes[2].gain);
  assert.ok(b.modes[1].memory > 0);
  assert.notEqual(b.pitchGains[1], a.pitchGains[1]);
  for (const frame of [a, b]) {
    frame.filter.invert(frame.weights).forEach((x, i) => close(x, raw.weights[i]));
    assert.ok(frame.modes.every(m => m.gain >= 2 ** -1.6 && m.gain <= 2 ** 1.6));
  }
  assert.deepEqual(profile, raw);
  assert.deepEqual(channel(3), dry);
  assert.equal(play(null, 2), null);
  assert.equal(eq.forecast(2.12), null);
  assert.equal(eq.weights, profile.weights);
  assert.equal(eq.pitchGains, null);
});

test('observations follow the rank across window changes and predictions never train it', () => {
  const { chamber, eq, play, select } = instrument();
  for (let j = 0; j <= 30; j++) play(36, j / 10);
  const before = eq.frame.modes[1];
  assert.ok(before.memory > 0.4);
  select([rows[0], [18, height(30), 0.5, 1], ...rows.slice(1)]);
  eq.step();
  const after = eq.frame.modes[2];
  assert.equal(after.rank, before.rank);
  close(after.memory, before.memory);
  assert.ok(eq.frame.modes[1].memory < before.memory);
  const expected = Array(11).fill(0.5);
  expected[8] = 0;
  chamber.time.leg.forecast = { expected, trust: 1 };
  eq.step();
  const learned = eq.frame.modes[2];
  assert.ok(learned.gain < after.gain);
  close(learned.memory, after.memory);
  const frozen = eq.weights.slice();
  eq.forecast(3.8);
  eq.step();
  assert.deepEqual(eq.weights, frozen);
  chamber.time.muted = true;
  eq.step();
  assert.equal(eq.ambient, null);
  assert.equal(eq.frame, null);
});

test('an isolated zero is a finite pair and silence restores the dry channel', () => {
  const { eq, profile, play, select } = instrument();
  select([rows[2]]);
  const frame = play(64, 0);
  assert.ok(Number.isFinite(frame.modes[0].gain));
  close(frame.filter.invert(frame.weights)[0], profile.weights[0]);
  eq.clear();
  assert.equal(eq.weights, profile.weights);
  select([]);
  assert.equal(play(64, 0.25), null);
});

test('a tone between sparse knots changes both neighbors within a single microphone band', () => {
  function hear(bin) {
    const { select, play } = instrument();
    select([rows[0], [12, height(24), 0.5, 1], [50, height(60), 0.5, 1], rows[3]]);
    return play(bin, 0);
  }
  const low = hear(30), high = hear(51);
  assert.equal(low.modes[1].band, low.modes[2].band);
  assert.ok(low.modes[1].gain > low.modes[2].gain);
  assert.ok(high.modes[1].gain < high.modes[2].gain);
  assert.ok(low.ambient.brightness < high.ambient.brightness);
  // On this single-bin input, the two triangular weights sum to one.
  const a = low.modes[1].prediction, b = low.modes[2].prediction;
  const endpoint = hear(24).modes;
  close(a + b, endpoint[1].prediction + endpoint[2].prediction);
});

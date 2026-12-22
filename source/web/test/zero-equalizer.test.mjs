import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { createSpatial } from '../src/chamber/audio/spatial.js';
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
    ink: { guide: { delta: 1 } },
    time: { armed: true, running: true, muted: false, leg: {} },
    synth: { playing: true, audio: { currentTime: 0 }, notes: [0, 2, 4, 7] },
    windowProfile: profile,
    microphone: {
      sample: () => predict.ambient,
      get hasSignal() { return predict.hasSignal; },
      forecast: predict.predict,
      atFrequency: predict.atFrequency,
    },
  };
  chamber.crests = createCrests(chamber);
  const eq = chamber.equalizer = createZeroEqualizer(chamber);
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
    return eq.ready() ? eq.frame : null;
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

test('an empty live prediction overrides memory, queued expectations and decaying levels', () => {
  const { chamber, profile, eq, play } = instrument();
  chamber.time.leg.forecast = { expected: Array(11).fill(1), trust: 1 };
  for (let j = 0; j <= 20; j++) play(36, j * 0.02, -12);
  assert.ok(eq.frame.points.some(p => p.memory > 0));
  assert.equal(play(36, 0.54, -91), null, 'observed, but the forecast at 120 ms is zero');
  assert.equal(chamber.microphone.hasSignal, true);
  assert.equal(eq.forecast(0.66), null);
  assert.ok(play(36, 0.64, -40));
  assert.equal(play(null, 0.66), null);
  assert.ok(chamber.microphone.sample().level > 0, 'the envelope still has a tail');
  assert.ok(play(36, 0.76, -40));
  profile.weights.fill(0);
  eq.step();
  assert.equal(eq.frame, null, 'no weighted ordinates');
  profile.weights.fill(1);
  chamber.ink.guide.delta = Infinity;
  eq.step();
  assert.equal(eq.frame, null, 'no usable aperture resolution');
});

test('measured frequency, zero height and combined precision remain independently addressable', () => {
  const { chamber, eq, play, select } = instrument();
  select([rows[0], [12, height(24), 0.5, 1], [50, height(60), 0.5, 1], rows[3]]);
  const first = play(30, 0);
  const lower = first.points.find(p => p.rank === 12);
  const upper = first.points.find(p => p.rank === 50);
  assert.equal(lower.measuredHz, 30 * binHz);
  assert.equal(lower.measuredHz, upper.measuredHz);
  assert.notEqual(lower.height, upper.height);
  assert.equal(lower.accuracy, null);
  close(lower.precision, lower.resolution / 2);
  const shifted = play(51, 0.08).points.find(p => p.rank === 12);
  assert.equal(lower.height, shifted.height);
  assert.notEqual(lower.frequency, shifted.frequency);
  for (let i = 5; i <= 96; i++) play(51, 0.02 * i);
  const stable = eq.frame.points.find(p => p.rank === 12);
  assert.ok(stable.accuracy > 0.95);
  close(stable.precision, stable.accuracy / (1 + stable.delta));
  chamber.ink.guide.delta = 0.25;
  eq.step();
  const finer = eq.frame.points.find(p => p.rank === 12);
  assert.equal(finer.accuracy, stable.accuracy);
  assert.equal(finer.measuredHz, stable.measuredHz);
  assert.ok(finer.precision > stable.precision);
  assert.notEqual(finer.gain, stable.gain);
});

test('the drawn frequency points and the spatial voice share one power-weighted 3D position', () => {
  const { chamber, profile, select, play } = instrument();
  select([rows[0], [12, height(24), 0.5, 1], [50, height(60), 0.5, 1], rows[3]]);
  const frame = play(30, 0);
  profile.tau = 2 * Math.PI;
  profile.widthAt = () => 0.5;
  chamber.ink.V = Vector3;
  chamber.ink.polar = (a, r, y) => new Vector3(r * Math.sin(a), y, r * Math.cos(a));
  chamber.skin = { radius: (_, r) => r };
  chamber.affine = { rank: () => 0 };
  chamber.synth.zPitch = [0, 1, 1, 2];
  const spatial = createSpatial(chamber);
  const positioned = [];
  const panner = () => Object.fromEntries(['X', 'Y', 'Z'].map((name, i) => [
    'position' + name, { setValueAtTime: v => { positioned[i] = v; } },
  ]));
  spatial.space = { bands: Array(2) };
  spatial.space.bands[1] = panner();
  const axis = new Vector3(0.2, 0.3, -0.1);
  const yOf = height => height / 114;
  const bin = spatial.followSurface(axis, yOf).get(1);
  const active = frame.points.filter(p => p.pitch === 1);
  assert.equal(bin.points.length, 2);
  const centroid = new Vector3();
  let mass = 0;
  bin.points.forEach(({ angle, point }, i) => {
    const mode = active[i];
    const local = point.clone().sub(axis);
    close(local.y, yOf(mode.height));
    close(Math.hypot(local.x, local.z), 0.405 + 0.19 * mode.precision);
    close(angle, 0.12 + (profile.tau - 0.24) * mode.frequency);
    centroid.addScaledVector(point, mode.power);
    mass += mode.power;
  });
  centroid.divideScalar(mass);
  close(centroid.distanceTo(bin.source), 0);
  close(centroid.distanceTo(new Vector3(...positioned)), 0);
});

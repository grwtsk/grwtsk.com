import { scoreMap, ticksForGap } from '../src/domain/score-map.js';
import { createWindowProfile } from '../src/chamber/score/bezier.js';
import { createScore } from '../src/chamber/score/closed-points.js';
import { comparisonTier, finishAt, playbackRange } from '../src/chamber/score/predictor.js';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync, createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import test from 'node:test';
import { loadSpectrum, spectrumDependencies } from '../src/domain/spectrum.js';

import { createInputs } from '../src/chamber/inputs.js';
import { createCrests } from '../src/chamber/score/crests.js';
import { createPartials } from '../src/chamber/score/partials.js';
import { createAffine, userBands } from '../src/domain/affine.js';
import { checkpoints } from '../src/chamber/score/apertures.js';
import { createSynth } from '../src/chamber/audio/voices.js';

const module = new WebAssembly.Module(readFileSync(new URL('../public/affine.wasm', import.meta.url)));
const hashes = new Map([
  ['freq-00', 'f3ecc2d20a07204ee5bcd27cc3e871224eafae52abebc917a93839a2ba43df53'],
  ['freq-01', '2d5e443f8356e6af44da8cd59ad3a58d18bb70bdbecf6d6b22a273385f78d8a8'],
  ['freq-02', '0ad25fb2b5b574a3e51b2c64fbf27a93b330397ddbc7b3ef97cf4bc57ea6271e'],
  ['freq-03', '8c5e57fa5b2e30f268d88eb5e5ead26a9fe13763845c9239a9223b25ffff9d16'],
  ['freq-04', '975d389198b2850449d5ba0e0c886047f6cdea730d7af0b11e4f0305fc2c235a'],
  ['freq-05', '602347f577519eeac1016a652e80a566ea802173e2b698643be83e07bf4939c0'],
]);
const fixtureHashes = new Map([
  ['apertures', '5373cadba31ce005ce2c6c2f289b85a65421109403aaf0adea08d07e18ffe502'],
  ['scores', '3c644c7f3bbae0c498358b6f00b7525de530a13ad14a914046342a3416cc4686'],
  ['cuts', '0f181b5d637f4765187218afe9ac9fafeea7f6c39d942e6caab87d5edb1084b2'],
]);

// Offline numerical fixtures are read separately and never attached to the stage.
function fixture(name) {
  const bytes = readFileSync(new URL(`../public/spectrum/${name}.bin`, import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), fixtureHashes.get(name));
  return bytes;
}

test('shared dependencies are unique and consumers wait only for their own inputs', () => {
  assert.deepEqual(
    spectrumDependencies.expand(['zeroLocus', 'orbits']),
    new Set(['zeroLocus', 'orbits', 'closedPoints', 'freq', ...hashes.keys(), 'affine']),
  );
  assert.deepEqual(
    spectrumDependencies.adherence(['freq']),
    new Set(['freq', 'closedPoints', 'zeroLocus', 'orbits', 'bezier', 'chamber']),
  );
});

test('live loading, probing and rendering use only the six frequency chunks', async (t) => {
  const digests = new Map();
  t.mock.method(globalThis, 'fetch', async (path, { mode }) => {
    assert.equal(mode, 'same-origin');
    const [, key] = /^\/spectrum\/(freq-0[0-5])\.bin$/.exec(path);
    assert.equal(digests.has(key), false, 'a shared bank must only load once');
    const digest = createHash('sha256');
    digests.set(key, digest);
    const file = new URL('../public' + path, import.meta.url);
    // Odd chunks exercise boundaries through 24-bit words.
    const stream = createReadStream(file, { highWaterMark: 65_537 });
    const body = Readable.toWeb(stream);
    stream.on('data', (chunk) => digest.update(chunk));
    return new Response(body);
  });
  const progress = [];
  const chamber = await loadSpectrum({
    module,
    onProgress: (fraction, ready) => progress.push({ fraction, ready }),
  });
  assert.deepEqual(Object.keys(chamber).sort(), ['affine', 'ordinates']);
  const { affine, ordinates } = chamber;
  assert.equal(affine.snapshot().userCount, 0);
  assert.equal(digests.size, hashes.size);
  assert.equal(progress[0].fraction, 0);
  assert.equal(progress.at(-1).fraction, 1);
  assert.ok(progress.at(-1).ready.has('chamber'));
  for (const { ready } of progress) {
    for (const name of fixtureHashes.keys()) assert.ok(!ready.has(name));
    if (ready.has('closedPoints')) {
      for (const name of ['affine', 'freq', ...hashes.keys()]) assert.ok(ready.has(name));
    }
  }
  for (let i = 1; i < progress.length; i++) assert.ok(progress[i].fraction > progress[i - 1].fraction);
  for (const [key, hash] of hashes) assert.equal(digests.get(key).digest('hex'), hash);
  assert.equal(ordinates.length, 6_000_000);
  assert.equal(ordinates[0], 14.134725570678711);
  assert.equal(ordinates.at(-1), 3_112_287.1270923615);
  for (let i = 1; i < 6; i++) assert.ok(ordinates[i * 1_000_000] > ordinates[i * 1_000_000 - 1]);
  chamber.windowProfile = createWindowProfile(chamber);
  assert.deepEqual(WebAssembly.Module.imports(module), []);
  chamber.synth = createSynth(chamber);
  // Exercise the optional adapter API only in this kernel test.
  affine.reserveInputs(Object.keys(userBands).length);
  chamber.inputs = createInputs(affine);
  chamber.score = createScore(chamber);
  chamber.crests = createCrests(chamber);
  chamber.partials = createPartials(chamber);
  // The Wasm search can first hit, miss and recover as the window narrows.
  // No score, target or checkpoint selection has been loaded.
  assert.equal(affine.next(97), null);
  const smallHeight = checkpoints[69][0];
  assert.equal(affine.probe(97, 101, checkpoints[57][0]), 101);
  assert.equal(affine.probe(97, 101, checkpoints[58][0]), 0);
  assert.equal(affine.probe(97, 101, checkpoints[69][0]), 101);
  assert.equal(affine.probe(97, 109, checkpoints[65][0], 7), 102);
  assert.equal(affine.probe(97, 109, checkpoints[65][0], 19), 109);
  for (const bits of [5, 6.5, 20, 2 ** 32 + 6, NaN]) {
    assert.throws(() => affine.probe(97, 109, smallHeight, bits), RangeError);
    assert.throws(() => affine.preview(97, 14, smallHeight, bits), RangeError);
    assert.throws(() => affine.sample(97, { ...chamber.windowProfile.init(), bits }), RangeError);
  }
  let probe = affine.probe(827969, 830000, checkpoints[22][0]);
  assert.equal(probe, null);
  let blocks = 1;
  while (probe === null && blocks++ < 10000) probe = affine.advanceProbe();
  assert.equal(probe, 827987);
  for (const channel of Object.values(userBands))
    assert.equal(affine.user(channel, channel / 4), channel / 4);
  const widths = new Set();
  for (const [high, count] of checkpoints) {
    const frame = affine.preview(101, count, high);
    affine.select(frame);
    const state = affine.snapshot();
    const bits = Math.ceil(Math.log2(count + 4 + 1));
    widths.add(bits);
    assert.equal(state.zeroCount, count);
    assert.equal(state.wordBits, bits);
    assert.equal(state.packed.length, Math.ceil(state.packedBits / 8));
    assert.equal(state.activeBands >>> 21, 15);
    assert.deepEqual(state.userValues, [0, 0.25, 0.5, 0.75]);
    if (count === 6_000_000) {
      assert.equal(state.packedBits, 251);
      assert.equal(state.packed.length, 32);
      assert.equal(state.activeBands, 2 ** 25 - 1);
    }
    const ranks = Array.from({ length: 21 }, (_, i) => affine.rank(i));
    assert.ok(ranks.every((rank) => rank >= 0 && rank <= count));
    affine.reserveInputs(0);
    affine.idle();
    affine.restore(structuredClone(state));
    assert.deepEqual(affine.snapshot(), state);
    assert.deepEqual(
      ranks,
      ranks.map((_, i) => affine.rank(i)),
    );
    assert.ok(affine.rank(frame.lead) > 0);
  }
  assert.equal(Math.min(...widths), 5);
  assert.equal(Math.max(...widths), 23);
  const profile = chamber.windowProfile;
  chamber.score.automatic = false;
  chamber.crests.cursor = 17;
  const change = (shape) => {
    Object.assign(profile.shape, shape);
    profile.spectrum();
    chamber.partials.present();
    return chamber.inputs.snapshot();
  };
  change({ low: 58, high: 61.4123 });
  assert.ok(Math.abs(chamber.crests.channel(17).re - 0.2160264275987553) < 1e-9);
  const clipped = change({ high: smallHeight });
  assert.equal(clipped.zeroCount, 2);
  assert.equal(clipped.zeroOffset, 12);
  assert.equal(clipped.userCount, 10);
  assert.equal(clipped.wordBits, 4);
  assert.deepEqual(clipped.userValues.slice(4), [58, smallHeight, 1.19, 0.065, 0.845, 0.555]);
  assert.equal(profile.Z.length, 2);
  assert.equal(new Set(profile.Z).size, 2);
  assert.equal(profile.active.length, 2);
  assert.ok(Math.abs(chamber.crests.channel(17).re - 0.21601938579232738) < 1e-9);
  const selected = Array.from({ length: 21 }, (_, i) => affine.rank(i)).filter(Boolean);
  assert.ok(selected.length && selected.every((r) => r === 13 || r === 14));
  assert.ok(profile.Z.every((g) => g > 58 && g < 61.4123));
  const levels = profile.frame.energy.slice();
  chamber.inputs.reserveInputs(64);
  chamber.inputs.setInput(63, 0);
  const edited = change({ r1: 0.4, r2: 0.6, h1: 0.1, h2: 0.8 });
  assert.equal(edited.userCount, 70);
  assert.equal(edited.userValues[63], 0);
  assert.notDeepEqual(profile.frame.energy, levels);
  assert.deepEqual(edited.userValues.slice(64), [58, smallHeight, 0.4, 0.1, 0.6, 0.8]);
  const empty = change({ low: profile.Z[0], high: profile.Z[1] });
  assert.equal(empty.zeroCount, 0);
  assert.equal(empty.activeBands & ((1 << 21) - 1), 0);
  assert.equal(profile.Z.length, 0);
  assert.equal(chamber.crests.channel(17).re, 0);
  chamber.inputs.reserveInputs(4);
  chamber.score.automatic = true;
  assert.equal(change({ ...profile.init(), high: smallHeight }).userCount, 4);
  assert.equal(profile.Z.length, 14);
  assert.equal(new Set(profile.Z).size, 14);

  assert.equal(affine.user(userBands.x, null), null);
  assert.equal(affine.read(userBands.x), null);
  assert.throws(() => affine.user(4, 1), RangeError);
  const measured = new Map();
  for (const x of [2, 104729, 829999]) {
    const [high, count] = checkpoints[0];
    affine.start(x, count, high);
    let steps = 1;
    while (!affine.step()) steps++;
    assert.equal(steps, 733);
    measured.set(x, affine.score());
    const result = affine.result();
    assert.equal(result.count, count);
    assert.ok(result.energy.every(Number.isFinite));
    affine.select(result);
    assert.ok(affine.rank(result.lead) > 0);
    assert.equal(affine.snapshot().activeBands >>> 21, 14);
  }
  // Without a Worker, the asynchronous fallback must publish only a fresh
  // measurement. The WASM search sees the chosen window and an open bound.
  chamber.lifetime = new AbortController().signal;
  chamber.crests.cursor = 97;
  chamber.ink = {};
  chamber.time = { queue: [] };
  chamber.resolutionStudy = { cursorCell: () => chamber.crests.cursor };
  const { promise, resolve, reject } = Promise.withResolvers();
  chamber.view = { refresh: resolve, paint: () => reject(new Error('Spectral measurement failed')) };
  chamber.score.syncAuto();
  assert.equal(chamber.ink.guide.locked, false);
  assert.equal(chamber.score.neighbor(1), null);
  await promise;
  chamber.score.syncAuto();
  const guide = chamber.ink.guide;
  assert.equal(guide.locked, true);
  assert.equal(guide.predicted, 101);
  assert.equal(guide.block.scores.length, guide.block.end - guide.block.first + 1);
  assert.equal(profile.shape.bits, guide.bits);
  assert.equal(profile.frame.count, guide.count);
  assert.equal(chamber.score.neighbor(1).x, guide.predicted);
  assert.equal(affine.probe(97, 830000, guide.required, guide.bits), guide.predicted);
  chamber.score.dispose();
  // Open the independent full-score reference only after every scan finishes.
  const reference = fixture('scores');
  for (const [x, score] of measured)
    assert.ok(Math.abs(score - reference.readInt16LE(2 * x) / 24000) < 0.000023);
});

test('offline reference decisions, nonrepeating transitions and day duration', () => {
  const affine = createAffine(module);
  const bytes = fixture('scores');
  const spectralSamples = new Int16Array(bytes.length / 2);
  for (let i = 0; i < spectralSamples.length; i++) spectralSamples[i] = bytes.readInt16LE(i * 2);
  const cutsByCell = fixture('cuts');
  const points = affine.loadScore(spectralSamples, cutsByCell, fixture('apertures'));
  assert.equal(cutsByCell.length, 830_001);
  assert.equal(spectralSamples.length, 830_001);
  // Each comparison window must meet the offline stable cutoff for every
  // cell it covers, including both sides of each playback boundary.
  for (let x = 2; x <= finishAt;) {
    const { first, last, end } = playbackRange(x);
    const tier = comparisonTier(end);
    for (let n = first; n <= end; n++) assert.ok(tier <= cutsByCell[n]);
    x = last + 1;
  }

  // Produce all spectral decisions before constructing the verification sieve.

  const decisions = Uint8Array.from(spectralSamples, (_, n) => Number(affine.passes(n)));
  const sieve = new Uint8Array(830_001).fill(1, 2);
  for (let p = 2; p * p < sieve.length; p++) {
    if (!sieve[p]) continue;
    for (let n = p * p; n < sieve.length; n += p) sieve[n] = 0;
  }
  assert.equal(
    decisions.findIndex((v, n) => v !== sieve[n]),
    -1,
  );
  assert.equal(points.length - 1, 66_021);
  assert.equal(points[0], 2);
  assert.equal(points.at(-1), 827_969);
  let ticks = 0;
  let longest = 0;
  for (let i = 1; i < points.length; i++) {
    const gap = points[i] - points[i - 1];
    assert.ok(gap > 0);
    ticks += gap === 1 ? 1 : 1 + gap / 2;
    longest = Math.max(longest, gap);
  }
  assert.equal(longest, 114);
  assert.equal(ticks, 480_004);
  // Exercise the actual scheduler under varying musical inflection.
  const score = scoreMap(points);
  const chamber = { time: { queue: [] } };
  chamber.windowProfile = createWindowProfile(chamber);
  const { dayTiming } = createScore(chamber);
  assert.equal(score.ticks, 480004);
  assert.equal(score.rank(2), 0);
  assert.equal(score.rank(4.99), 1);
  assert.equal(score.rank(827969), 66021);
  const wave = score.waveform(128);
  assert.equal(Math.max(...wave), 1);
  assert.ok(Math.min(...wave) > 0);
  const after97 = affine.next(97);
  assert.equal(after97.predicted, 101);
  assert.equal(checkpoints[after97.stableTier][1], 204);
  assert.equal(checkpoints[after97.tier][1], 14);
  let smaller = 0,
    moreThanTwice = 0;
  let duration = 0;
  for (let i = 1; i < score.points.length; i++) {
    const x = score.points[i - 1],
      y = score.points[i];
    const { target, predicted, tier, stableTier } = affine.next(x);
    assert.equal(target, y);
    assert.equal(predicted, y);
    const count = checkpoints[tier][1];
    const stableCount = checkpoints[stableTier][1];
    assert.ok(count <= stableCount);
    if (count < stableCount) smaller++;
    if (2 * count < stableCount) moreThanTwice++;
    assert.ok(count > 0 && count <= 6_000_000);
    const leg = { x, y, ticks: ticksForGap(y - x), feel: { ratio: 1 + 0.2 * Math.cos(i) } };
    const timing = dayTiming(leg);
    assert.ok(timing.duration > 0);
    assert.ok(Math.abs(timing.lag) <= 0.43);
    duration += timing.duration;
    chamber.time.queue[0] = leg;
  }
  assert.equal(smaller, 22_948);
  assert.equal(moreThanTwice, 18_226);
  assert.equal(chamber.time.queue[0].timing.lag, 0);
  assert.ok(Math.abs(duration - 86400) < 1e-6);
});

test('dynamic input widths, numeric identity, masks above 32 bits and atomic recovery', () => {
  const a = createAffine(module, { userCount: 0 });
  for (const n of [0, 1, 2, 3, 4, 11, 12, 31, 32, 33, 255, 256, 4096]) {
    a.reserveInputs(n);
    const state = a.snapshot();
    assert.equal(state.wordBits, Math.ceil(Math.log2(n + 1)));
    assert.equal(state.packedBits, n);
    assert.equal(state.packed.length, Math.ceil(n / 8));
  }
  a.user(4095, -0);
  a.user(0, 0.125);
  const original = a.snapshot();
  a.user(0, 0.875);
  const changed = a.snapshot();
  assert.notDeepEqual(changed, original);
  assert.equal(changed.activity[128] & (1 << 20), 1 << 20);
  assert.deepEqual(changed.packed, original.packed);
  assert.throws(() => a.restore({ ...changed, userValues: Array(4096).fill(null) }), RangeError);
  assert.deepEqual(a.snapshot(), changed);
  assert.throws(() => a.reserveInputs(4097), RangeError);
  a.reserveInputs(1);
  assert.equal(a.read(4095), null);
  a.restore(structuredClone(original));
  assert.equal(a.read(0), 0.125);
  assert.ok(Object.is(a.read(4095), -0));
  assert.deepEqual(a.snapshot(), original);
});

test('non-integer or wrapped inputs cannot alias a reserved band or clear the frame', () => {
  const affine = createAffine(module);
  affine.user(userBands.x, 0);
  const before = affine.snapshot();
  for (const bad of [NaN, Infinity, -1, 0.5, 2 ** 32]) {
    assert.equal(affine.read(bad), null);
    assert.throws(() => affine.user(bad, 1), RangeError);
    assert.throws(() => affine.select({ count: bad, packed: new Uint8Array(10) }), RangeError);
    assert.deepEqual(affine.snapshot(), before);
  }
  assert.equal(affine.read(userBands.x), 0);
});

test('point selection depends only on signal and preserves the input', () => {
  const scores = Int16Array.of(0, 0, 16_000, 16_001, 16_050, -1);
  const before = scores.slice();
  assert.deepEqual(
    createAffine(module).loadScore(scores, new Uint8Array(scores.length)),
    Uint32Array.of(3, 4),
  );
  assert.deepEqual(scores, before);
});

test('cancelled loads stop before fetch and truncated data cannot signal completion', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(Uint8Array.of(1)));
  await assert.rejects(loadSpectrum({ signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(request.mock.callCount(), 0);
  const progress = [];
  await assert.rejects(loadSpectrum({ module, onProgress: (n) => progress.push(n) }), /Incomplete/);
  assert.ok(!progress.includes(1));
});

test('an invalid frequency delta blocks the entire chamber', async (t) => {
  const readiness = [];
  t.mock.method(globalThis, 'fetch', async (path) => {
    assert.match(path, /^\/spectrum\/freq-0[0-5]\.bin$/);
    const bytes = new Uint8Array(3_000_000).fill(1);
    if (path.endsWith('freq-05.bin')) bytes.fill(0, bytes.length - 3);
    return new Response(bytes);
  });
  await assert.rejects(
    loadSpectrum({ module, onProgress: (_, ready) => readiness.push(ready) }),
    /Invalid zero deltas/,
  );
  assert.ok(readiness.length > 1);
  for (const ready of readiness)
    for (const name of ['freq', 'closedPoints', 'orbits', 'zeroLocus', 'bezier', 'chamber'])
      assert.ok(!ready.has(name));
});

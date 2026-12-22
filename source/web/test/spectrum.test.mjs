import { scoreMap, ticksForGap } from '../src/domain/score-map.js';
import { createWindowProfile } from '../src/chamber/score/bezier.js';
import { createScore } from '../src/chamber/score/closed-points.js';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import test from 'node:test';
import { closedPoints, loadSpectrum, spectrumDependencies } from '../src/domain/spectrum.js';

const hashes = new Map([
  ['freq-00', 'f3ecc2d20a07204ee5bcd27cc3e871224eafae52abebc917a93839a2ba43df53'],
  ['freq-01', '2d5e443f8356e6af44da8cd59ad3a58d18bb70bdbecf6d6b22a273385f78d8a8'],
  ['freq-02', '0ad25fb2b5b574a3e51b2c64fbf27a93b330397ddbc7b3ef97cf4bc57ea6271e'],
  ['freq-03', '8c5e57fa5b2e30f268d88eb5e5ead26a9fe13763845c9239a9223b25ffff9d16'],
  ['freq-04', '975d389198b2850449d5ba0e0c886047f6cdea730d7af0b11e4f0305fc2c235a'],
  ['freq-05', '602347f577519eeac1016a652e80a566ea802173e2b698643be83e07bf4939c0'],
  ['scores', '3c644c7f3bbae0c498358b6f00b7525de530a13ad14a914046342a3416cc4686'],
  ['cuts', '0f181b5d637f4765187218afe9ac9fafeea7f6c39d942e6caab87d5edb1084b2'],
]);

test('shared dependencies are unique and consumers wait only for their own inputs', () => {
  assert.deepEqual(
    spectrumDependencies.expand(['zeroLocus', 'orbits']),
    new Set(['zeroLocus', 'orbits', 'closedPoints', 'scores']),
  );
  assert.deepEqual(spectrumDependencies.adherence(['freq']), new Set(['freq', 'bezier', 'chamber']));
});

test('all spectral decisions, nonrepeating transitions and day duration', async (t) => {
  const digests = new Map();
  t.mock.method(globalThis, 'fetch', async (path, { mode }) => {
    assert.equal(mode, 'same-origin');
    const [, key] = /^\/spectrum\/(freq-0[0-5]|scores|cuts)\.bin$/.exec(path);
    assert.equal(digests.has(key), false, 'a shared bank must only load once');
    const digest = createHash('sha256');
    digests.set(key, digest);
    const file = new URL('../public' + path, import.meta.url);
    // Odd chunks exercise boundaries through both 16- and 24-bit words.
    const stream = createReadStream(file, { highWaterMark: 65_537 });
    const body = Readable.toWeb(stream);
    stream.on('data', (chunk) => digest.update(chunk));
    return new Response(body);
  });
  const progress = [];
  const { ordinates, spectralSamples, cutsByCell } = await loadSpectrum({
    onProgress: (fraction, ready) => progress.push({ fraction, ready }),
  });
  assert.equal(progress[0].fraction, 0);
  assert.equal(progress.at(-1).fraction, 1);
  assert.ok(progress.at(-1).ready.has('chamber'));
  for (let i = 1; i < progress.length; i++) assert.ok(progress[i].fraction > progress[i - 1].fraction);
  for (const [key, hash] of hashes) assert.equal(digests.get(key).digest('hex'), hash);
  assert.equal(ordinates.length, 6_000_000);
  assert.equal(ordinates[0], 14.134725570678711);
  assert.equal(ordinates.at(-1), 3_112_287.1270923615);
  for (let i = 1; i < 6; i++) assert.ok(ordinates[i * 1_000_000] > ordinates[i * 1_000_000 - 1]);
  assert.equal(cutsByCell.length, 830_001);
  assert.equal(spectralSamples.length, 830_001);

  // Produce all spectral decisions before constructing the verification sieve.
  const points = closedPoints(spectralSamples);
  const decisions = Uint8Array.from(spectralSamples, (value) => Number(value > 16_000));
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
  const score = scoreMap(closedPoints(spectralSamples));
  const chamber = {
    spectralSamples,
    cutsByCell,
    points: score.points,
    dayTicks: score.ticks,
    ordinates,
    time: { queue: [] },
  };
  chamber.windowProfile = createWindowProfile(chamber);
  const { minimum, dayTiming } = createScore(chamber);
  assert.equal(score.ticks, 480004);
  assert.equal(score.rank(2), 0);
  assert.equal(score.rank(4.99), 1);
  assert.equal(score.rank(827969), 66021);
  const wave = score.waveform(128);
  assert.equal(Math.max(...wave), 1);
  assert.ok(Math.min(...wave) > 0);
  let duration = 0;
  for (let i = 1; i < score.points.length; i++) {
    const x = score.points[i - 1],
      y = score.points[i];
    const result = minimum(x);
    assert.equal(result.target, y);
    assert.ok(result.count > 0 && result.count <= 6_000_000);
    const leg = { x, y, ticks: ticksForGap(y - x), feel: { ratio: 1 + 0.2 * Math.cos(i) } };
    const timing = dayTiming(leg);
    assert.ok(timing.duration > 0);
    assert.ok(Math.abs(timing.lag) <= 0.43);
    duration += timing.duration;
    chamber.time.queue[0] = leg;
  }
  assert.equal(chamber.time.queue[0].timing.lag, 0);
  assert.ok(Math.abs(duration - 86400) < 1e-6);
});

test('point selection depends only on signal and preserves the input', () => {
  const scores = Int16Array.of(0, 0, 16_000, 16_001, 16_050, -1);
  const before = scores.slice();
  assert.deepEqual(closedPoints(scores), Uint32Array.of(3, 4));
  assert.deepEqual(scores, before);
});

test('cancelled loads stop before fetch and truncated data cannot signal completion', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(Uint8Array.of(1)));
  await assert.rejects(loadSpectrum({ signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(request.mock.callCount(), 0);
  const progress = [];
  await assert.rejects(loadSpectrum({ onProgress: (n) => progress.push(n) }), /Incomplete/);
  assert.ok(!progress.includes(1));
});

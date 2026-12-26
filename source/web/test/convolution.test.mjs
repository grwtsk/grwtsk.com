import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { convolve, createConvolver, primeSet } from '../src/chamber/convolution.js';
import { finishAt } from '../src/chamber/score/predictor.js';
import { strikes } from '../src/chamber/piano.js';
import { hertz } from '../src/chamber/voices.js';

const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-10, x + ' != ' + y);
const signal = fn => Float64Array.from({ length: 88 }, (_, i) => fn(i));

test('the pitch convolver matches a direct circular sum across all 88 keys', () => {
  const a = signal(i => Math.sin(0.17 * i));
  const b = signal(i => Math.cos(0.44 * i) / 88);
  const result = convolve(a, b);
  for (let i = 0; i < 88; i++)
    near(result[i], a.reduce((sum, x, j) => sum + x * b[(88 + i - j) % 88], 0));
  const shift = convolve(signal(i => Number(i === 87)), signal(i => Number(i === 1)));
  assert.equal(shift[0], 1);
  assert.equal(shift.reduce((x, y) => x + y), 1);
});

test('the detector alone selects one half-open turn including the active crossing', () => {
  const first = 36;
  const block = { first, points: [41, 43, 47, 53, 59, 79, 83, 89, 113, 127, 131],
    scores: new Float64Array(100).fill(0.9) };
  block.scores[47 - first] = 2 / 3;
  block.scores[53 - first] = Number.NaN;
  block.scores[59 - first] = 0.5;
  const chosen = primeSet(block, 83);
  assert.deepEqual(chosen.map(v => v.prime), [41, 43, 79, 83, 89, 113]);
  // Raising the signal across the threshold admits a crossing. Missing
  // points stay absent even when the corresponding cell score is high.
  block.scores[47 - first] = 2 / 3 + 1e-10;
  assert.deepEqual(primeSet(block, 83).map(v => v.prime), [41, 43, 47, 79, 83, 89, 113]);
  assert.equal(primeSet(block, 127)[0].prime, 83, 'the left endpoint belongs to the turn');
  assert.deepEqual(primeSet({ first: 0, scores: [1, 1, 1, 1], points: [0, 1, 2, 3] }, 2),
    [{ prime: 2, score: 1 }, { prime: 3, score: 1 }]);
  const last = { first: finishAt, scores: [1, 1], points: [finishAt, finishAt + 1] };
  assert.deepEqual(primeSet(last, finishAt), [{ prime: finishAt, score: 1 }]);
});

test('independent verification of prime identities and MIDI pitches across the recorded day', () => {
  // The offline reference and sieve are verification fixtures only.
  const data = readFileSync(new URL('../public/spectrum/scores.bin', import.meta.url));
  const sieve = new Uint8Array(finishAt + 1).fill(1, 2);
  for (let p = 2; p * p <= finishAt; p++)
    if (sieve[p]) for (let j = p * p; j <= finishAt; j += p) sieve[j] = 0;
  let seed = 2026;
  const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32);
  const targets = [2, 3, 83, 89, 251, 257, 263, finishAt];
  for (let i = 0; i < 128; i++) targets.push(sieve.indexOf(1, Math.floor(random() * finishAt)));
  for (const p of targets) {
    const first = Math.max(2, p - 52);
    const scores = Float64Array.from({ length: 110 }, (_, i) => data.readInt16LE((first + i) * 2) / 24000);
    const points = Array.from(scores.keys()).filter(i => scores[i] > 2 / 3).map(i => first + i);
    const expected = [];
    for (let q = Math.max(2, p - 44); q < p + 44 && q <= finishAt; q++)
      if (sieve[q]) expected.push(q);
    const selected = primeSet({ points, first, scores }, p);
    const c = createConvolver();
    for (let j = 0; j < 100; j++) {
      const amplitude = random();
      c.add(2 ** (random() * 22), amplitude, amplitude * Math.sin(j));
    }
    const voices = c.finish(selected, p);
    assert.deepEqual(voices.map(v => v.prime), expected);
    assert.ok(voices.some(v => v.prime === p));
    assert.equal(new Set(voices.map(v => v.rank)).size, voices.length);
    near(voices.reduce((sum, v) => sum + v.level, 0), 0.8);
    for (const v of voices) {
      assert.equal(v.score, scores[v.prime - first]);
      assert.equal(v.rank, v.prime % 88);
      near(v.frequency, 440 * 2 ** ((21 + v.prime % 88 - 69) / 12));
      near(v.rate * hertz(v.root), v.frequency);
      assert.ok(v.velocity > 0 && v.velocity <= 1);
    }
  }
});

test('every spectral turn can modulate a chord without playing any other key', () => {
  const selected = [83, 89, 97].map(prime => ({ prime, score: 1 }));
  for (const turns of [-1, 0, 1, 3]) {
    const c = createConvolver();
    c.add(hertz(21 + 1 + 88 * turns), 1, 0.6);
    const result = c.finish(selected, 89);
    assert.deepEqual(result.map(v => v.rank), [83, 1, 9]);
    assert.equal(result[1].velocity, 1);
    assert.ok(result[0].velocity < createConvolver().finish(selected, 89)[0].velocity);
    assert.deepEqual(c.finish([], 89), []);
  }
});

test('velocity follows detection strength, symmetric proximity, and signed phase', () => {
  const selected = [83, 107, 131].map(prime => ({ prime, score: 1 }));
  const baseline = createConvolver().finish(selected, 107);
  near(baseline[0].velocity, baseline[2].velocity);
  assert.ok(baseline[0].velocity < baseline[1].velocity);
  const weaker = createConvolver().finish([{ prime: 83, score: 0.75 }, ...selected.slice(1)], 107);
  assert.ok(weaker[0].velocity < baseline[0].velocity);
  const chords = [-1, 1].map(sign => {
    const c = createConvolver();
    c.add(hertz(21 + 83), 1, sign);
    return c.finish(selected, 107);
  });
  assert.ok(chords[0][0].level < chords[1][0].level);
  assert.deepEqual(chords[0].map(v => v.rate), chords[1].map(v => v.rate));
});

test('the sampler retains exact identities and applies the shared bend at the residue seam', () => {
  const voices = createConvolver().finish([{ prime: 263, score: 1 }, { prime: 269, score: 0.95 }], 263);
  const frame = { voices, phrasing: { cents: [12, 8, 4, 2, 0] } };
  for (const elapsed of [0, 0.5]) {
    const notes = strikes(frame, 1, elapsed);
    assert.deepEqual(notes.map(n => n.prime), [263, 269]);
    assert.deepEqual(notes.map(n => n.rank), [87, 5]);
    for (const n of notes) {
      const frequency = hertz(21 + n.rank);
      near(n.rate * hertz(n.root), frequency * 2 ** ((elapsed ? 4 : 12) / 1200));
      near(n.bends.at(-1).rate * hertz(n.root), frequency);
    }
  }
});

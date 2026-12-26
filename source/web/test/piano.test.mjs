import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { preloadOpening, roots, strikes } from '../src/chamber/piano.js';
import { inRange, voices } from '../src/chamber/voices.js';
import { durationForGap } from '../src/chamber/score/transport.js';

test('each of the 23 CC0 stereo roots and its license ship in the production build', () => {
  const dir = new URL('../dist/piano/', import.meta.url);
  const files = [...roots.map(n => n + '.mp3'), 'LICENSE.txt'];
  assert.equal(roots.length, 23);
  assert.deepEqual(readdirSync(dir).sort(), files.sort());
  for (const name of files) {
    assert.deepEqual(readFileSync(new URL(name, dir)), readFileSync(new URL('../public/piano/' + name, import.meta.url)));
  }
  assert.match(readFileSync(new URL('LICENSE.txt', dir), 'utf8'), /CC0 1\.0/);
});

const hz = key => 440 * 2 ** ((key - 69) / 12);

test('every in-range rank keeps its exact pitch, contribution and dynamics, including unisons', () => {
  const ceiling = hz(108);
  assert.equal(inRange(27.5 - 1e-8), false);
  assert.equal(inRange(ceiling + 1e-8), false);
  const partials = [27, 27.5, 440.73, 440.73, 441.05, ceiling, 4400]
    .map((frequency, rank) => ({ frequency, rank, contribution: [30, 1e-12, 1, 2, 4, 3, 90][rank] }));
  const chord = voices(partials);
  assert.deepEqual(chord.map(v => v.rank), [1, 2, 3, 4, 5]);
  assert.deepEqual(chord.map(v => v.layer), [0, 0, 1, 2, 2]);
  const notes = strikes({ voices: chord }, 1);
  assert.equal(notes.length, chord.length);
  for (const [i, note] of notes.entries()) {
    const { frequency, contribution } = partials[i + 1];
    assert.ok(Math.abs(note.rate * hz(note.root) - frequency) < 1e-10);
    assert.equal(chord[i].velocity, contribution / 4);
    assert.ok(note.level > 0);
    assert.ok(Math.abs(note.level / notes[3].level - chord[i].velocity) < 1e-12);
  }
  assert.ok(Math.abs(notes.reduce((sum, note) => sum + note.level, 0) - 0.8) < 1e-12);
  const silent = voices([{ frequency: 440, contribution: 0, rank: 0 }]);
  assert.equal(silent[0].level, 0);
  assert.equal(silent[0].velocity, 0);
  assert.deepEqual(strikes({ voices: [] }, 1), []);
});

test('no voice limit or gain inflation for a dense chord', () => {
  const partials = Array.from({ length: 321 }, (_, rank) => ({
    frequency: 400 + rank / 10, contribution: 1 / (rank + 1), rank,
  }));
  const notes = strikes({ voices: voices(partials) }, 2);
  assert.equal(notes.length, partials.length);
  assert.ok(notes.every(n => n.level > 0));
  assert.ok(notes.reduce((sum, n) => sum + n.level, 0) < 1);
});

test('opening downloads cover every root for the wrapped spectrum', async t => {
  const bytes = readFileSync(new URL('../public/spectrum/freq-00.bin', import.meta.url));
  const partials = [];
  let cumulative = 0;
  for (let j = 0; j < bytes.length; j += 3) {
    cumulative += bytes.readUIntLE(j, 3);
    const frequency = 17 * cumulative / 2 ** 19;
    if (frequency > hz(108)) break;
    partials.push({ frequency, rank: j / 3, contribution: 1 });
  }
  const used = new Set(voices(partials).map(v => v.root));
  t.mock.method(globalThis, 'fetch', async () => ({ ok: false }));
  const opening = preloadOpening(new AbortController().signal);
  assert.ok([...used].every(key => opening.has(key)));
  assert.deepEqual([...opening.keys()], roots);
  assert.equal(globalThis.fetch.mock.callCount(), roots.length);
  await Promise.all(opening.values());
});

test('88 piano keys, three dynamics and rate-adjusted offsets stay within one recording', () => {
  const used = new Set();
  for (let key = 21; key <= 108; key++) {
    const frame = { voices: voices([1, 2, 4].map((contribution, rank) => ({
      frequency: hz(key), contribution, rank,
    }))) };
    for (const gap of [1, 4, 6, 12, 14, 114]) {
      const duration = durationForGap(gap);
      const chord = strikes(frame, duration);
      assert.equal(chord.length, 3);
      for (const [layer, note] of chord.entries()) {
        used.add([note.root, layer].join('/'));
        assert.ok(Math.abs(note.root - key) <= 2);
        assert.ok(roots.every(n => Math.abs(n - key) >= Math.abs(note.root - key)));
        assert.ok(Math.abs(note.rate - 2 ** ((key - note.root) / 12)) < 1e-12);
        assert.equal(note.offset, 4 * layer);
        assert.ok(note.level > 0 && note.level < 1);
        assert.ok(note.remaining <= duration);
        assert.ok(note.remaining * note.rate < 4);
        for (const t of [0.05, note.remaining - 0.01]) {
          const resumed = strikes(frame, duration, t)[layer];
          assert.ok(Math.abs(resumed.offset - note.offset - t * note.rate) < 1e-12);
          assert.equal(resumed.remaining, note.remaining - t);
          assert.ok(resumed.release <= resumed.remaining);
          assert.ok(resumed.level <= note.level);
          assert.ok(resumed.offset + resumed.remaining * resumed.rate <= note.offset + 3.926);
        }
      }
      assert.deepEqual(strikes(frame, duration, chord[0].remaining), []);
    }
  }
  assert.equal(used.size, 69);
  assert.deepEqual(strikes({}, 0), []);
});

test('every voice follows the same bends relative to its own frequency', () => {
  const cents = [22, -16, 8, -3, 0];
  const chord = voices([27.5, 240.3, 440.86, 2400, hz(108)].map((frequency, rank) => ({
    rank, frequency, contribution: 1,
  })));
  const notes = strikes({ voices: chord, phrasing: { cents } }, 1);
  assert.equal(notes.length, chord.length);
  for (const [i, note] of notes.entries()) {
    const knots = [{ time: 0, rate: note.rate }, ...note.bends];
    assert.equal(knots.length, cents.length);
    for (const [j, knot] of knots.entries()) {
      assert.equal(knot.time, j / 4);
      const pitch = chord[i].frequency * 2 ** (cents[j] / 1200);
      assert.ok(Math.abs(knot.rate * hz(note.root) - pitch) < 1e-10);
    }
  }
});

test('resuming a long chord neither restarts shorter samples nor boosts the surviving voices', () => {
  // Both pitches share a root but consume their recording at different rates.
  const frame = { voices: voices([70.9, 67.1].map((key, rank) => ({
    rank, frequency: hz(key), contribution: 1,
  }))) };
  const [fast, slow] = strikes(frame, 6);
  assert.equal(fast.root, slow.root);
  assert.ok(fast.remaining < 4 && slow.remaining > 4.14);
  const tail = strikes(frame, 6, 4);
  assert.equal(tail.length, 1);
  assert.equal(tail[0].level, slow.level);
  assert.equal(tail[0].position, 4 * slow.rate);
  assert.deepEqual(strikes(frame, 6, slow.remaining), []);
});

test('mid-bend resume integrates the pitch curve without replaying the strike', () => {
  for (const key of [21, 43, 63, 84, 108]) {
    const frame = {
      voices: voices([{ rank: 0, frequency: hz(key), contribution: 1 }]),
      phrasing: { cents: [22, -16, 8, -3, 0] },
    };
    const [note] = strikes(frame, 8);
    const knots = [{ rate: note.rate, time: 0 }, ...note.bends];
    const total = note.remaining;
    assert.equal(knots.length, 5);
    const step = total / 1000;
    let cursor = 0;
    for (let i = 0; i < 1000; i++) {
      const elapsed = step * i;
      const [resumed] = strikes(frame, 8, elapsed);
      assert.ok(Math.abs(resumed.offset - 8 - cursor) < 1e-10);
      const segment = Math.floor(i / 250);
      const a = knots[segment].rate, b = knots[segment + 1].rate;
      const fraction = (i % 250) / 250;
      assert.ok(Math.abs(resumed.rate - (a + fraction * (b - a))) < 1e-10);
      cursor += (a + (fraction + 0.002) * (b - a)) * step;
      assert.ok(cursor <= 3.925001);
    }
    assert.deepEqual(strikes(frame, 8, total), []);
  }
});

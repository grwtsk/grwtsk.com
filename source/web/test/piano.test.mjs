import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { roots, strike } from '../src/chamber/piano.js';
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

test('88 piano keys, three dynamics and rate-adjusted offsets stay within one recording', () => {
  const used = new Set();
  for (let pianoKey = 21; pianoKey <= 108; pianoKey++) {
    for (const [gap, layer] of [[1, 0], [4, 0], [6, 1], [12, 1], [14, 2], [114, 2]]) {
      const frame = { pianoKey, p: 2, next: 2 + gap };
      const duration = durationForGap(gap);
      const note = strike(frame, duration, 0);
      used.add([note.root, layer].join('/'));
      assert.ok(Math.abs(note.root - pianoKey) <= 2);
      assert.ok(roots.every(n => Math.abs(n - pianoKey) >= Math.abs(note.root - pianoKey)));
      assert.equal(note.rate, 2 ** ((pianoKey - note.root) / 12));
      assert.equal(note.offset, 4 * layer);
      assert.ok(note.level > 0 && note.level + 0.32 < 1);
      assert.ok(note.remaining <= duration);
      assert.ok(note.remaining * note.rate < 4);
      for (const t of [0.05, note.remaining - 0.01]) {
        const resumed = strike(frame, duration, t);
        assert.equal(resumed.offset, note.offset + t * note.rate);
        assert.equal(resumed.remaining, note.remaining - t);
        assert.ok(resumed.release <= resumed.remaining);
        assert.ok(resumed.level <= note.level);
        assert.ok(resumed.offset + resumed.remaining * resumed.rate <= note.offset + 3.926);
      }
      assert.equal(strike(frame, duration, note.remaining), null);
    }
  }
  assert.equal(used.size, 69);
  assert.equal(strike({ p: 827969, next: 827969 }, 0, 0), null);
});

test('mid-bend resume integrates the pitch curve without replaying the strike', () => {
  for (const key of [21, 43, 63, 84, 108]) {
    const frame = { p: 7, next: 29, pianoKey: key, phrasing: { cents: [22, -16, 8, -3, 0] } };
    const note = strike(frame, 8, 0);
    const knots = [{ rate: note.rate, time: 0 }, ...note.bends];
    const total = note.remaining;
    assert.equal(knots.length, 5);
    const step = total / 1000;
    let cursor = 0;
    for (let i = 0; i < 1000; i++) {
      const elapsed = step * i;
      const resumed = strike(frame, 8, elapsed);
      assert.ok(Math.abs(resumed.offset - 8 - cursor) < 1e-10);
      const segment = Math.floor(i / 250);
      const a = knots[segment].rate, b = knots[segment + 1].rate;
      const fraction = (i % 250) / 250;
      assert.ok(Math.abs(resumed.rate - (a + fraction * (b - a))) < 1e-10);
      cursor += (a + (fraction + 0.002) * (b - a)) * step;
      assert.ok(cursor <= 3.925001);
    }
    assert.equal(strike(frame, 8, total), null);
  }
});

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { dayTicks, finishAt, playbackRange } from '../src/chamber/score/predictor.js';
import { anchors, localSeconds, locate } from '../src/chamber/score/time.js';

test('local time follows browser wall time through midnight and both DST transitions', () => {
  const timezone = process.env.TZ;
  try {
    process.env.TZ = 'America/Los_Angeles';
    const seconds = iso => localSeconds(new Date(iso));
    assert.equal(seconds('2026-01-01T07:59:59.999Z'), 86_399.999);
    assert.equal(seconds('2026-01-01T08:00:00Z'), 0);
    assert.equal(seconds('2026-03-08T09:59:59Z'), 7199);
    assert.equal(seconds('2026-03-08T10:00:00Z'), 10800);
    assert.equal(seconds('2026-11-01T08:15:30.250Z'), 4530.25);
    assert.equal(seconds('2026-11-01T09:15:30.250Z'), 4530.25);
  } finally {
    if (timezone === undefined) delete process.env.TZ;
    else process.env.TZ = timezone;
  }
});

test('clock data regenerates from the offline spectral reference', () => {
  const script = fileURLToPath(new URL('../scripts/generate-clock.mjs', import.meta.url));
  execFileSync(process.execPath, [script, '--check']);
});

test('each block starts at its first owned crossing and covers the day without gaps', () => {
  // Independent verification only. The player obtains its points by spectral scan.
  const sieve = new Uint8Array(finishAt + 1).fill(1, 2);
  for (let p = 2; p * p <= finishAt; p++) {
    if (sieve[p]) for (let k = p * p; k <= finishAt; k += p) sieve[k] = 0;
  }
  let previous, block, ticks = 0, crossings = 0;
  for (let x = 2; x <= finishAt; x++) {
    if (!sieve[x]) continue;
    if (previous) ticks += x - previous === 1 ? 1 : 1 + (x - previous) / 2;
    previous = x;
    crossings++;
    const { base } = playbackRange(x);
    const seconds = (ticks * 86_400) / dayTicks;
    if (base !== block?.base) {
      if (block) {
        assert.equal(block.end, seconds);
        assert.equal(locate(seconds - 1e-7).base, block.base);
      }
      block = anchors(base);
      assert.equal(block.base, base);
      assert.equal(block.start, seconds);
      assert.ok(block.start < block.end);
      assert.deepEqual(locate(seconds), { base, start: seconds });
    }
    if (x < finishAt) assert.equal(locate(seconds).base, base);
  }
  assert.equal(previous, finishAt);
  assert.equal(crossings, 66_022);
  assert.equal(ticks, dayTicks);
  assert.equal(block.end, 86_400);
  assert.equal(locate(86_399.999).base, block.base);
  assert.equal(locate(-0.001).base, block.base);
  assert.deepEqual(locate(86_400), { base: 2, start: 0 });
  assert.deepEqual(locate(86_400 + 43_200), locate(43_200));
  assert.throws(() => locate(NaN), RangeError);
  assert.throws(() => anchors(3), RangeError);
});

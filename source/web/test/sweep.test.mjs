import assert from 'node:assert/strict';
import test from 'node:test';
import { sweep } from '../src/chamber/score/sweep.js';

function finish(it) {
  let r;
  do r = it.next();
  while (!r.done);
  return r.value;
}

// Independent scalar evaluation, including the two adjacent samples of
// the Rust weight interpolant. Every cell uses a fresh cosine per rank.
function direct(z, start, length, high, bits) {
  const area = 0.15 * (1.19 * 1.555 + 0.845 * 1.935);
  const scale = 2 ** bits;
  function at(i) {
    if (i === 0 || i >= 65536) return 0;
    let low = 0,
      high = 1;
    for (let j = 0; j < 40; j++) {
      const t = (low + high) / 2,
        s = 1 - t;
      const height = s * s * t * 0.195 + s * t * t * 1.665 + t ** 3;
      if (height < i / 65536) low = t;
      else high = t;
    }
    const t = (low + high) / 2;
    return 3 * (1 - t) * t * ((1 - t) * 1.19 + t * 0.845);
  }
  const out = new Float64Array(length);
  const times = Float64Array.from(out, (_, i) => Math.log(start + i));
  for (const root of z) {
    if (root >= high) break;
    const g = Math.round(scale * root) / scale;
    if (g >= high) continue;
    const pos = (g / high) * 65536,
      i = Math.floor(pos);
    const w = at(i) * (i + 1 - pos) + at(i + 1) * (pos - i);
    for (let j = 0; j < length; j++) out[j] -= w * Math.cos(times[j] * g);
  }
  return out.map((v, i) => (v * 2 * Math.PI * Math.sqrt(start + i)) / (area * high * times[i]));
}

function compare(z, start, length, high, bits) {
  const expected = direct(z, start, length, high, bits);
  const actual = finish(sweep(z, start, length, high, bits));
  assert.equal(actual.length, expected.length);
  for (let k = 0; k < actual.length; k++) {
    assert.ok(Math.abs(actual[k] - expected[k]) < 1e-8, 'cell ' + (start + k));
    assert.equal(actual[k] > 2 / 3, expected[k] > 2 / 3);
  }
  return actual;
}

test('dyadic block moments match direct cosine sums, including high words and cancellation', () => {
  // Reach all 41 source bits without a large fixture or a precomputed score.
  const high = 3_112_287.2770923614;
  const roots = Float64Array.from(
    { length: 18_000 },
    (_, i) => Math.round(((i + 0.75) * high * 524288) / 18000) / 524288,
  );
  const pending = sweep(roots, 827940, 36, high);
  assert.equal(pending.next().done, false);
  pending.return();
  for (const bits of [6, 13, 19]) compare(roots, 827940, 36, high, bits);
});

test('broad intervals split without losing or repeating cells', () => {
  const roots = Float64Array.from({ length: 2048 }, (_, i) => 1 + 0.731 * i);
  compare(roots, 512, 128, 1500, 9);
});

test('strict source cut, coincident rounded ranks and zero-weight endpoints', () => {
  const roots = Float64Array.of(14.125, 14.126, 19.999, 20, 20.001);
  const signal = compare(roots, 2, 8, 20, 6);
  const single = finish(sweep(roots.slice(0, 1), 2, 8, 20, 6));
  assert.deepEqual(
    signal,
    single.map((v) => v * 2),
  );
  assert.deepEqual(finish(sweep(roots, 2, 8, 14.125)), new Float64Array(8));
  for (const bits of [5, 20, 7.5, NaN]) assert.throws(() => sweep(roots, 2, 8, 20, bits).next(), RangeError);
});

test('ambiguous scores on either side of the threshold use direct rank order', () => {
  // 4,095 distinct source ranks round to zero. The last rank nearly
  // reaches the threshold at the chosen aperture. Eight cells together
  // exercise the block method while one cell requests the scalar path.
  const roots = Float64Array.from({ length: 4096 }, (_, i) => (i === 4095 ? 14.125 : (i + 1) / 2 ** 19));
  const x = 131071;
  for (const sign of [-1, 1]) {
    const high = 244.094218394 + sign * 1e-6;
    const expected = finish(sweep(roots, x, 1, high, 6))[0];
    assert.ok(Math.abs(expected - 2 / 3) < 1e-6);
    assert.equal(expected > 2 / 3, sign < 0);
    assert.equal(finish(sweep(roots, x - 2, 8, high, 6))[2], expected);
  }
});

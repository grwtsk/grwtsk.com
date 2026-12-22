import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkpoints } from '../src/chamber/score/apertures.js';
import { packWindow, payloadBits, unpackWindow } from '../src/chamber/score/ordinate-memory.js';
import { sweep } from '../src/chamber/score/sweep.js';

// Read only the original little-endian u24 differences. Accumulation
// continues through file boundaries, independently of the browser decoder.
const bank = new Float64Array(6_000_000);
let rank = 0, sum = 0;
for (let part = 0; part < 6; part++) {
  const bytes = readFileSync(new URL(`../public/spectrum/freq-0${part}.bin`, import.meta.url));
  for (let j = 0; j < bytes.length; j += 3) {
    sum += bytes.readUIntLE(j, 3);
    bank[rank++] = sum / 524_288;
  }
}
assert.equal(rank, bank.length);

function scores(z, high, bits) {
  const scan = sweep(z, 94, 24, high, bits);
  for (;;) {
    const result = scan.next();
    if (result.done) return result.value;
  }
}

test('all six million absolute positions survive rounding, including coincident ranks', () => {
  for (const bits of [6, 19]) {
    const bytes = packWindow(bank, 0, bits);
    assert.equal(bytes.length, Math.ceil((11 + 6_000_000 * (5 + bits)) / 8));
    const window = unpackWindow(bytes);
    assert.equal(window.count, bank.length);
    const grid = 2 ** bits;
    let same = 0;
    for (let i = 0; i < window.count; i++) {
      if (window.z[i] !== Math.round(bank[i] * grid) / grid) assert.fail(`wrong rank ${i + 1}`);
      if (window.z[i] === window.z[i - 1]) same++;
    }
    assert.equal(same > 0, bits === 6);
  }
});

test('the eleven header bits and every difference match an independent bit stream', () => {
  const tier = 69;
  const [high, count] = checkpoints[tier];
  for (let bits = 6; bits <= 19; bits++) {
    let expected = BigInt(tier) + (BigInt(bits - 6) << 7n);
    let previous = 0;
    for (let i = 0; i < count; i++) {
      const q = Math.round(bank[i] * 2 ** bits);
      expected |= BigInt(q - previous) << BigInt(11 + i * (bits + 5));
      previous = q;
    }
    const bytes = packWindow(bank.subarray(0, count), tier, bits);
    for (const byte of bytes) {
      assert.equal(byte, Number(expected & 255n));
      expected >>= 8n;
    }
    assert.equal(expected, 0n);
    const window = unpackWindow(bytes);
    assert.equal(window.high, high);
    assert.equal(window.bits, bits);
    assert.equal(window.tier, tier);
    assert.deepEqual(packWindow(window.z, tier, bits), bytes);
  }
});

test('replay needs only a packed window and the requested time interval', () => {
  for (const [tier, bits] of [[69, 6], [65, 7], [52, 13], [40, 9], [39, 19]]) {
    const source = bank.slice(0, checkpoints[tier][1]);
    const bytes = packWindow(source, tier, bits);
    const expected = scores(source, checkpoints[tier][0], bits);
    source.fill(NaN);
    const window = unpackWindow(bytes);
    bytes.fill(0);
    assert.deepEqual(scores(window.z, window.high, window.bits), expected);
  }
});

test('invalid precision, prefix, differences and headers fail before replay', () => {
  const z = bank.slice(0, 14);
  for (const bits of [5, 6.5, 20, '6', NaN, Infinity]) {
    assert.throws(() => payloadBits(14, bits), RangeError);
    assert.throws(() => packWindow(z, 69, bits), RangeError);
  }
  for (const tier of [-1, 70, 68.5, '69', NaN])
    assert.throws(() => packWindow(z, tier, 6), RangeError);
  for (const count of [-1, 6_000_001, 1.5, NaN])
    assert.throws(() => payloadBits(count, 6), RangeError);
  for (const invalid of [z.slice(0, 13), Float64Array.of(...z, 61), z.toReversed(),
    z.with(0, NaN), z.with(0, 0), z.with(0, -1), z.with(13, Infinity), z.with(13, 62),
    Float64Array.from(z, (_, i) => i + 32)])
    assert.throws(() => packWindow(invalid, 69, 6), RangeError);

  const bytes = packWindow(z, 69, 6);
  const overflow = bytes.slice();
  overflow.fill(255, 2, 7);
  const zero = bytes.slice();
  zero.fill(0, 1, 3);
  for (const malformed of [null, [], bytes.slice(0, 1), bytes.slice(1), Uint8Array.of(...bytes, 0),
    bytes.with(0, 70), bytes.with(1, bytes[1] | 7), bytes.with(-1, 128), overflow, zero])
    assert.throws(() => unpackWindow(malformed), RangeError);
});

import { checkpoints } from './apertures.js';

// Little-endian bit stream. The first seven bits identify the checkpoint,
// the next four give the fractional precision minus six. The checkpoint
// determines the rank count, so no length or crossing data is stored.
export function payloadBits(count, bits) {
  if (!Number.isInteger(count) || count < 0 || count > checkpoints[0][1] ||
      !Number.isInteger(bits) || bits < 6 || bits > 19)
    throw new RangeError('Invalid ordinate count or precision');
  return 11 + count * (5 + bits);
}

export function packWindow(z, tier, bits) {
  if (!Number.isInteger(tier) || tier < 0 || tier >= checkpoints.length)
    throw new RangeError('Invalid spectral checkpoint');
  const [high, count] = checkpoints[tier];
  const size = payloadBits(count, bits);
  if (!(z instanceof Float64Array) || z.length < count ||
      (z.length > count && !(z[count] >= high && Number.isFinite(z[count]))))
    throw new RangeError('Wrong spectral prefix');
  const bytes = new Uint8Array(Math.ceil(size / 8));
  const grid = 2 ** bits, width = 5 + bits, bound = 2 ** width;
  bytes[0] = tier | ((bits - 6) << 7);
  let word = (bits - 6) >>> 1, used = 3, index = 1, previous = 0;
  for (let i = 0; i < count; i++) {
    const g = z[i];
    if (!(g > 0 && g < high) || (i && g < z[i - 1]))
      throw new RangeError('Invalid ordinate sequence');
    // Round positions before differencing, so errors never accumulate.
    // Neighbouring ranks may coalesce. Preserve each occurrence.
    const q = Math.round(g * grid);
    const delta = q - previous;
    if (!q || delta >= bound) throw new RangeError('Unrepresentable ordinate difference');
    previous = q;
    // At most 7 pending bits and a 24-bit difference fit in a JS word.
    word |= delta << used;
    used += width;
    while (used >= 8) {
      bytes[index++] = word;
      word >>>= 8;
      used -= 8;
    }
  }
  if (used) bytes[index] = word;
  return bytes;
}

export function windowHeader(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 2)
    throw new RangeError('Missing spectral header');
  const tier = bytes[0] & 127;
  const bits = 6 + (bytes[0] >>> 7) + ((bytes[1] & 7) << 1);
  if (tier >= checkpoints.length) throw new RangeError('Invalid spectral checkpoint');
  const [high, count] = checkpoints[tier];
  const size = payloadBits(count, bits);
  if (bytes.length !== Math.ceil(size / 8)) throw new RangeError('Wrong spectral payload length');
  if (size % 8 && bytes.at(-1) >>> (size % 8)) throw new RangeError('Nonzero spectral padding');
  return { tier, high, count, bits };
}

export function unpackWindow(bytes) {
  const { tier, high, count, bits } = windowHeader(bytes);
  const grid = 2 ** bits, width = 5 + bits, mask = (1 << width) - 1;
  // The unrounded source lies strictly below the endpoint. Its nearest
  // grid value may fall on or just above it, in which case its weight is zero.
  const stop = high * grid + 0.5;
  const z = new Float64Array(count);
  let word = bytes[1] >>> 3, used = 5, index = 2, q = 0;
  for (let i = 0; i < count; i++) {
    while (used < width) {
      word |= bytes[index++] << used;
      used += 8;
    }
    // Only a difference fits a 32-bit word. Accumulate the absolute
    // position in a Number (less than 2^41 on the largest checkpoint).
    q += word & mask;
    if (!q || q >= stop) throw new RangeError('Ordinate outside the spectral window');
    z[i] = q / grid;
    word >>>= width;
    used -= width;
  }
  return { z, tier, high, count, bits };
}

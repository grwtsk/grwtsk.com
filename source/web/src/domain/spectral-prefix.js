// A prefix begins at absolute rank zero. The main loader uses the same little-
// endian 24-bit deltas and 19 fractional bits across multiple Wasm chunks.
export function decodePrefix(bytes) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length % 3)
    throw new RangeError('Expected complete packed ordinates');
  const heights = [];
  let total = 0n;
  for (let i = 0; i < bytes.length; i += 3) {
    const delta = bytes[i] + 256 * bytes[i + 1] + 65536 * bytes[i + 2];
    if (!delta) throw new RangeError('Ordinates must increase');
    total += BigInt(delta);
    const digits = (total * 5n ** 19n).toString().padStart(20, '0');
    heights.push(digits.slice(0, -19) + '.' + digits.slice(-19));
  }
  return heights;
}

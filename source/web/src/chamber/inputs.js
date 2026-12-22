import { builtInCount, handleNames } from '../domain/affine.js';

// Keep adapter slots stable. Manual curve coordinates follow the registered
// controls, so a resize cannot turn an old handle into a new device value.
export function createInputs(affine) {
  let registered = builtInCount;
  let manual = null;
  function bindShape(shape) {
    if (Boolean(manual) !== Boolean(shape))
      affine.reserveInputs(registered + (shape ? handleNames.length : 0));
    manual = shape;
    if (!shape) return null;
    const controls = {};
    handleNames.forEach((key, i) => {
      controls[key] = affine.user(registered + i, shape[key]);
    });
    return controls;
  }
  function checkCount(count) {
    if (!Number.isInteger(count) || count < builtInCount || count > 4096 - handleNames.length)
      throw new RangeError('Invalid stage input count');
  }
  function reserveInputs(count) {
    checkCount(count);
    if (registered === count) return;
    if (manual) affine.reserveInputs(registered);
    registered = count;
    affine.reserveInputs(count + (manual ? handleNames.length : 0));
    if (manual) bindShape(manual);
  }
  function setInput(index, value) {
    if (!Number.isInteger(index) || index < builtInCount || index >= registered)
      throw new RangeError('Unregistered adapter band');
    return affine.user(index, value);
  }
  function snapshot() {
    return { ...affine.snapshot(), registered, manual: Boolean(manual) };
  }
  function restore(state) {
    checkCount(state.registered);
    const { zeroOffset, zeroCount, packedBits, packed, userCount, userValues, shape, cursor, elliptic } =
      state;
    if (
      typeof state.manual !== 'boolean' ||
      typeof elliptic !== 'boolean' ||
      typeof state.automatic !== 'boolean' ||
      state.manual !== !state.automatic ||
      userCount !== state.registered + (state.manual ? handleNames.length : 0) ||
      !(packed instanceof Uint8Array) ||
      !Number.isInteger(packedBits) ||
      packedBits < userCount ||
      packedBits > 32 * 21 + userCount ||
      !Array.isArray(userValues) ||
      !shape ||
      !handleNames.every((key) => Number.isFinite(shape[key])) ||
      (state.manual && handleNames.some((key, i) => shape[key] !== userValues[state.registered + i]))
    )
      throw new RangeError('Invalid stage dependencies');

    // Recompute the spectral digits from the supplied window on this bank.
    // Control bits may occupy the same byte as the last spectral digit.
    const expected = affine.sample(cursor, shape);
    const spectralBits = packedBits - userCount;
    if (
      elliptic
        ? zeroOffset || zeroCount || spectralBits
        : expected.offset !== zeroOffset ||
          expected.count !== zeroCount ||
          expected.packed.length !== Math.ceil(spectralBits / 8) ||
          expected.packed.some((byte, i) => {
            const width = Math.min(8, spectralBits - 8 * i);
            return byte !== (packed[i] & ((1 << width) - 1));
          })
    )
      throw new RangeError('Window and spectral sources disagree');
    affine.restore(state);
    registered = state.registered;
    manual = state.manual ? shape : null;
  }
  return { bindShape, reserveInputs, setInput, snapshot, restore };
}

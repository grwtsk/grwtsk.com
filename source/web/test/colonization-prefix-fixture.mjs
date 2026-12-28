import { decodePrefix } from '../src/domain/spectral-prefix.js';
import { selectPhases } from '../src/colonization/bank.js';
import { primesThrough } from '../src/k-theory/k0.js';
import { selectState } from '../src/k-theory/selection.js';

// Fixed-width fixture for comparing the original short Wasm prefix
// against decimal arithmetic. The public projection uses bankField.
export function prefixState(bytes) {
  const frames = decodePrefix(bytes).map(height => [height]);
  return selectState({ frames, limit: 97, count: 5, precision: 15 });
}

// A common set of 25 columns for small, exhaustive reference calculations.
export function prefixPhases(bytes) {
  return selectPhases(Float64Array.from(decodePrefix(bytes), Number), [...primesThrough(97)]);
}

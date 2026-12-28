import { decodePrefix } from '../src/domain/spectral-prefix.js';
import { selectState } from '../src/k-theory/selection.js';

// Fixed-width fixture for comparing the original short Wasm prefix
// against decimal arithmetic. The public projection uses bankField.
export function prefixState(bytes) {
  const frames = decodePrefix(bytes).map(height => [height]);
  return selectState({ frames, limit: 97, count: 5, precision: 15 });
}

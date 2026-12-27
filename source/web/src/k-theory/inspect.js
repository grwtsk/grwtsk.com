import { primesThrough } from './k0.js';
import { specZ, supportGenerator } from './spec-z.js';
import { prismaticCoordinates } from './prismatic.js';

// A headless projection. Never infer support from a truncated local residue.
export function inspectState(state, depth) {
  const spectrum = specZ(primesThrough(state.limit));
  const generator = supportGenerator(state.total);
  return {
    ...state,
    generator: String(generator),
    closed: spectrum.zeroLocus(generator),
    open: spectrum.principalOpen(generator),
    local: prismaticCoordinates(state.total, depth),
  };
}

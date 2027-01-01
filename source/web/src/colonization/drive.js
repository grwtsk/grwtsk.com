import { fluidStep, lightSpeed } from './dynamics.js';

// One fluid step of signal travel per sustainable frame. Changing the
// time unit, rather than substituting a new divisor in just the lens,
// preserves Φ/c², v/c and the dimensionless Stokes and Reynolds numbers.
export function mediumClock(cadence, elapsed) {
  const fps = Math.min(cadence.hz, cadence.fps);
  const rate = fps * fluidStep;
  return {
    fps, rate, c: rate * lightSpeed,
    // Never bank time from suspension or an unexpectedly long paint.
    delta: Math.min(0.1, elapsed * rate),
  };
}

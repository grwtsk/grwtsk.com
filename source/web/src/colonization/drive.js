import { fluidStep, lightSpeed } from './dynamics.js';

// One fluid step of signal travel per sustainable frame. Changing the
// time unit, rather than substituting a new divisor in just the lens,
// preserves Φ/c², v/c and the dimensionless Stokes and Reynolds numbers.
export function mediumClock(cadence, elapsed) {
  const fps = Math.min(cadence.hz, cadence.fps,
    cadence.pipelined && cadence.ready && cadence.delivered ? cadence.delivered : Infinity);
  const rate = fps * fluidStep;
  // Each admitted worker frame carries one full solver tick. Browser
  // timestamp rounding (16.6/16.7 ms) must not cause alternating single
  // and double solves. A paused clock still advances by exactly zero.
  return {
    fps, rate, c: rate * lightSpeed,
    // Never bank time from suspension or an unexpectedly long paint.
    delta: cadence.pipelined && elapsed > 0 ? fluidStep : Math.min(0.1, elapsed * rate),
  };
}

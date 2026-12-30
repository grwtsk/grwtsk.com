import { fluidStep, lightSpeed, referenceTime } from './dynamics.js';

// One fluid step of signal travel per sustainable frame. Changing the
// time unit, rather than substituting a new divisor in just the lens,
// preserves Φ/c², v/c and the dimensionless Stokes and Reynolds numbers.
export function mediumClock(cadence, elapsed) {
  const fps = Math.min(cadence.hz, cadence.fps);
  const rate = fps * fluidStep;
  // Express delivered cadence in refresh slots. Sub-millisecond jitter
  // at a slot boundary must not make full contraction flicker.
  const slots = Math.max(1, Math.round(cadence.hz / cadence.delivered));
  const capacity = Math.min(cadence.calibration, cadence.hz / (fps * slots));
  return {
    fps, rate, c: rate * lightSpeed, capacity,
    // Never bank time from suspension or an unexpectedly long paint.
    delta: Math.min(0.1, elapsed * rate),
  };
}

// The drive is measured in medium seconds. Acceleration over one
// reference crossing time reaches c at full delivered throughput.
// Release uses the same live inertia/drag ratio as the bud integrator.
export function createDrive(decay = () => referenceTime) {
  let sign = 0, speed = 0;
  function advance(dt, capacity = 1) {
    if (!dt) return { speed, travel: 0 };
    const initial = speed;
    if (!sign) {
      if (!speed) return { speed, travel: 0 };
      const tau = decay();
      const end = Math.min(dt, Math.max(0, tau * Math.log(Math.abs(speed) / 1e-5)));
      const travel = -speed * tau * Math.expm1(-end / tau);
      speed = end < dt ? 0 : initial * Math.exp(-dt / tau);
      return { speed, travel };
    }
    const target = sign * capacity;
    const change = target - initial;
    const duration = Math.abs(change) * referenceTime;
    const ramp = Math.min(dt, duration);
    speed = dt >= duration ? target : initial + Math.sign(change) * dt / referenceTime;
    const travel = (initial + speed) * ramp / 2 + speed * (dt - ramp);
    return { speed, travel };
  }
  return {
    advance,
    set(direction) { sign = direction; },
    reset() { sign = speed = 0; },
  };
}

import { referenceTime } from './dynamics.js';

const coastFloor = 1e-5;

// Resolve each midnight in the browser's current zone. Advancing the
// calendar rather than adding 24 hours includes skipped and repeated
// hours, even when a local clock change occurs at midnight itself.
export function localDay(now = Date.now()) {
  const date = new Date(now);
  const start = date.setHours(0, 0, 0, 0);
  const end = date.setHours(24, 0, 0, 0);
  const duration = end - start;
  if (!(duration > 0)) throw new RangeError('Invalid local day');
  return { start, end, duration, fraction: (now - start) / duration };
}

// Hold duration is fixed at the initial press, even through midnight.
// Measure from the last direction change so frame frequency, repeats
// and throttled rendering cannot shift the exact light-speed endpoint.
export function createDrive(decay = () => referenceTime) {
  let held = 0, beta = 0, duration, since, last;

  function read(now = Date.now()) {
    if (!held && !beta) return 0;
    last = Math.max(last, now); // A clock rewind cannot count a segment twice.
    if (held) return Math.max(-1, Math.min(1, beta + held * (last - since) / duration));
    // The moving tree may change the drag time on each coast interval.
    beta *= Math.exp((since - last) / (1000 * decay()));
    since = last;
    if (Math.abs(beta) < coastFloor) beta = 0;
    return beta;
  }

  // Travel during the displayed interval, in light seconds. Sample
  // the wall clock for speed even after a suspended or dropped frame,
  // but never replay hours of camera motion in a single fluid step.
  function advance(dt, now = Date.now()) {
    if (!held) {
      if (!beta) return { speed: 0, travel: 0 };
      // Ignore the part of a coast outside the rendered interval.
      // Integrate to the exact rest threshold, even if a frame skips it.
      const elapsed = Math.max(0, (now - since) / 1000), tau = decay();
      // Date.now() resolves whole milliseconds while RAF is fractional.
      // Avoid dropping a sliver on every round-up of the wall clock.
      const start = elapsed - dt > 1 / 1000 ? elapsed - dt : 0;
      const end = Math.min(elapsed, tau * Math.log(Math.abs(beta) / coastFloor));
      const travel = end > start ? beta * tau * Math.exp(-start / tau) * -Math.expm1((start - end) / tau) : 0;
      return { speed: read(now), travel: Math.max(-dt, Math.min(dt, travel)) };
    }
    const speed = read(now);
    const ramp = Math.min(dt, (last - since) / 1000);
    const seconds = duration / 1000;
    const clipped = Math.max(0, (last - since) / 1000 - seconds * (1 - held * beta));
    const changing = Math.max(0, ramp - clipped);
    const travel = speed * ramp - held * changing ** 2 / (2 * seconds);
    return { speed, travel };
  }

  function set(direction, now = Date.now()) {
    if (direction !== 0 && direction !== 1 && direction !== -1)
      throw new RangeError('Expected a signed drive direction');
    const speed = read(now);
    if (direction === held) return speed;
    if (!held) {
      duration = localDay(now).duration;
      if (!speed) last = now;
    }
    held = direction;
    since = last;
    beta = !held && Math.abs(speed) < coastFloor ? 0 : speed;
    return beta;
  }

  function reset() {
    held = beta = 0;
  }
  return { read, set, reset, advance };
}

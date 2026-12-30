import { lightSpeed, referenceTime } from './dynamics.js';
import { gapCDF } from './zero-gaps.js';

// Quasi-static weak field in (ct,x,y,z). Keep the instantaneous Poisson
// solution for momentum exchange. Only the metric has a response history.
export function createSpacetime(field, spectrum) {
  const { cells, width, spacing, strength } = field;
  const invC2 = 1 / (lightSpeed * lightSpeed);
  const potential = new Float64Array(field.potential.length);
  const acceleration = field.acceleration.map(a => new Float64Array(a.length));
  const past = [], free = [];
  const previous = new Float64Array(potential.length), older = previous.slice();
  let dt0 = 0, dt1 = 0, mass = 0;

  function capture(span) {
    const frame = free.pop() ?? { values: new Float64Array(potential.length) };
    frame.span = span;
    frame.values.set(field.potential);
    frame.mass = field.mass;
    past.push(frame);
  }

  // A still scene has existed for the entire response window. There is
  // no artificial flash at startup or when reducing motion.
  function reset() {
    while (past.length) free.push(past.pop());
    capture(Infinity);
    mass = field.mass;
    potential.set(field.potential);
    previous.set(potential);
    older.set(potential);
    dt0 = dt1 = 0;
    field.gradient(potential, acceleration);
  }

  // Integrate the delay distribution over each actual simulation interval.
  // For a step in mass the response is exactly F(t/tau) on this clock,
  // independent of how the interval is subdivided. All cells share F.
  function advance(dt) {
    if (!Number.isFinite(dt) || dt < 0) throw new RangeError('Invalid metric time step');
    if (!dt) return;
    dt1 = dt0 || dt;
    dt0 = dt;
    older.set(previous);
    previous.set(potential);
    capture(dt / referenceTime);
    potential.fill(0);
    mass = 0;
    let age = 0, cumulative = 0;
    for (let i = past.length - 1; i >= 0; i--) {
      const frame = past[i];
      age += frame.span;
      const next = age >= spectrum.max ? 1 : gapCDF(spectrum, age);
      const weight = next - cumulative;
      mass += weight * frame.mass;
      if (weight > 0) for (let j = 0; j < potential.length; j++)
        potential[j] += weight * frame.values[j];
      cumulative = next;
      if (age >= spectrum.max) {
        while (i-- > 0) free.push(past.shift());
        break;
      }
    }
    field.gradient(potential, acceleration);
  }

  const sample = (x, y, z, out) => field.sample(x, y, z, out, acceleration);
  const psi = (x, y, z, values = potential) => field.value(x, y, z, values) * invC2;
  function tensor(x, y, z, out) {
    const p = 2 * psi(x, y, z);
    out[0] = -1 - p;
    out[1] = out[2] = out[3] = 1 - p;
    return out;
  }
  // Proper time of a stationary observer divided by proper length per
  // coordinate length. Transport a local physical velocity in scene time.
  const diagonal = [0, 0, 0, 0];
  function rate(x, y, z) {
    tensor(x, y, z, diagonal);
    return Math.sqrt(-diagonal[0] / diagonal[1]);
  }

  // Linearized covariant R_abcd for h_ab = -2 psi delta_ab.
  // Sample only when requested. Spatial stencils use one mesh spacing.
  // The backward time stencil supports unequal steps and x^0 = ct.
  function curvature(x, y, z, a, b, c, d) {
    const point = [0, x, y, z];
    function shifted(i, s, j, t, values) {
      point[i] += s;
      point[j] += t;
      const value = psi(point[1], point[2], point[3], values);
      point[1] = x;
      point[2] = y;
      point[3] = z;
      return value;
    }
    function h(i, j) {
      if (i > j) return h(j, i);
      const s = spacing;
      if (i === 0) {
        if (!dt0) return 0;
        if (j === 0) return 2 * invC2 / (dt0 + dt1) *
          ((psi(x, y, z) - psi(x, y, z, previous)) / dt0 -
           (psi(x, y, z, previous) - psi(x, y, z, older)) / dt1);
        const diff = values => shifted(j, s, j, 0, values) - shifted(j, -s, j, 0, values);
        return (diff(potential) - diff(previous)) / (2 * s * lightSpeed * dt0);
      }
      if (i === j) return (shifted(i, s, i, 0) - 2 * psi(x, y, z) + shifted(i, -s, i, 0)) / (s * s);
      return (shifted(i, s, j, s) + shifted(i, -s, j, -s) -
        shifted(i, s, j, -s) - shifted(i, -s, j, s)) / (4 * s * s);
    }
    return (a === c ? h(b, d) : 0) + (b === d ? h(a, c) : 0) -
      (a === d ? h(b, c) : 0) - (b === c ? h(a, d) : 0);
  }

  reset();
  return { cells, width, spacing, strength, potential, sample, tensor, curvature, rate, advance, reset,
    get mass() { return mass; } };
}

import { lightSpeed } from './dynamics.js';
import { fieldSampler } from './gravity.js';
import { metricSources } from './metric-sources.js';

// Keep one reader for successive render snapshots, with no access to
// writable solver state or to the delay history.
export function metricView(snapshot) {
  const { value, sample } = fieldSampler(snapshot.cells, snapshot.spacing);
  const invC2 = 1 / (lightSpeed * lightSpeed);
  snapshot.sample = (x, y, z, out) => sample(x, y, z, out, snapshot.acceleration);
  snapshot.lapse = (x, y, z) => Math.sqrt(1 + 2 * (value(x, y, z, snapshot.potential) * invC2));
  return snapshot;
}

// Quasi-static weak field in (ct,x,y,z). Keep the instantaneous Poisson
// solution for momentum exchange. Only the metric has a response history.
export function createSpacetime(field, responses) {
  const { cells, width, spacing, strength } = field;
  const invC2 = 1 / (lightSpeed * lightSpeed);
  const potential = new Float64Array(field.potential.length);
  const acceleration = field.acceleration.map(a => new Float64Array(a.length));
  const sources = responses && metricSources(field, responses);
  const previous = new Float64Array(potential.length), older = previous.slice();
  let dt0 = 0, dt1 = 0, mass = 0;

  // Feed the instantaneous force solver and the metric the identical
  // eight-corner stencil. Only the metric sees spectral delays.
  function begin() {
    field.begin();
    sources?.begin();
  }
  const deposit = (x, y, z, m) => field.deposit(x, y, z, m, sources?.store);
  function read(dt) {
    if (sources) mass = sources.solve(dt, potential);
    else {
      mass = field.mass;
      potential.set(field.potential);
    }
    field.gradient(potential, acceleration);
  }

  function reset() {
    read(Infinity);
    previous.set(potential);
    older.set(potential);
    dt0 = dt1 = 0;
  }

  function advance(dt) {
    if (!Number.isFinite(dt) || dt < 0) throw new RangeError('Invalid metric time step');
    if (!dt) return;
    dt1 = dt0 || dt;
    dt0 = dt;
    older.set(previous);
    previous.set(potential);
    read(dt);
  }

  const sample = (x, y, z, out) => field.sample(x, y, z, out, acceleration);
  const psi = (x, y, z, values = potential) => field.value(x, y, z, values) * invC2;
  const lapse = (x, y, z) => Math.sqrt(1 + 2 * psi(x, y, z));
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
  // Let the surface solver sample the same frozen clock in bulk.
  rate.potential = potential;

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
  return { cells, width, spacing, strength, potential, acceleration, sample, tensor, curvature, lapse, rate,
    begin, deposit, cloud: sources?.cloud, advance, reset,
    get mass() { return mass; } };
}

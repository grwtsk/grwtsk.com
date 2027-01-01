import { lightSpeed } from './dynamics.js';
import { createKernel } from './kernels.js';
import { poisson } from './poisson.js';

// The free-flow 16³ MAC grid lives in one Wasm instance from freeze to
// the last pressure projection. Its leading Solver is also used by the
// ordinary pressure inverse, with exactly the same basis and multipliers.
export function macGrid(h, viscosity) {
  const n = 16, size = n ** 3, length = 26 * size + n * n + 6;
  const kernel = createKernel('fluid', 8 * length);
  if (!kernel) return null;
  const { exports, base, memory } = kernel;
  const solve = poisson(n, h, undefined, kernel);
  const buffer = new Float64Array(memory.buffer, base, length);
  // Shared layout through Fluid.output in kernels/mac.rs. Only the
  // pressure inverse and frozen coefficients use the remaining memory.
  const start = 3 * size + n * n;
  const view = (k, rows = 1) => buffer.subarray(start + k * size, start + (k + rows) * size);
  const axes = k => [view(k), view(k + 1), view(k + 2)];
  const faces = view(0, 3), velocity = axes(0), advected = axes(3);
  const metric = view(6), potential = view(7), volume = axes(8);
  const output = start + 11 * size, c2 = lightSpeed ** 2;
  const geometry = { volume, residual: () => exports.residual(base, h, true) };

  function freeze(values) {
    if (values.length !== size) throw new RangeError('Mismatched fluid and metric grids');
    metric.set(values);
    const status = exports.freeze(base, c2);
    if (status < 0) throw new RangeError('Invalid fluid metric signature');
    return status ? geometry : null;
  }

  function evolve(dt, curved) {
    if (!exports.evolve(base, dt, h, 1 / c2, viscosity, curved))
      throw new RangeError('Metric exceeds weak-field viscosity limit');
  }

  function project(curved, delta) {
    if (delta) for (let k = 0; k < 3; k++) advected[k].set(delta[k]);
    const speed = exports.project(base, h, curved, Boolean(delta));
    if (speed < 0) throw new RangeError('Fluid metric pressure projection did not converge');
    return speed;
  }

  function sample(point, out) {
    exports.sample(base, h, point[0], point[1], point[2]);
    for (let k = 0; k < 3; k++) out[k] = buffer[output + 1 + k];
    return out;
  }

  return { faces, velocity, advected, potential, solve, freeze, evolve, project, sample,
    get before() { return buffer[output]; } };
}

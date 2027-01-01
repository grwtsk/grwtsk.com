import { displacedMass, lightSpeed, referenceMass } from './dynamics.js';
import { createKernel } from './kernels.js';

// The live undriven grid projects the equal and opposite reaction after
// the entire batch. Keep the particle arrays in Wasm across substeps, so
// the tree and contact solvers see the same state without repacking tips.
export function createBudExchange(grid, buds, nodes, spacing, metric) {
  const size = 16 ** 3, capacity = buds.length;
  // Mirrors Fields and the capacity-strided workspace in kernels/exchange.rs.
  // Per bud there are ten doubles, a 288-byte sample and one u32 node index.
  const length = 13 * size + 2 + 6 * nodes + 10 * capacity;
  // Each node also stores its inverse diagonal and parent for junctions.
  const kernel = createKernel('exchange', 8 * length + (288 + 4) * capacity + 12 * nodes);
  if (!kernel) return;
  const { exports, memory, base } = kernel;
  let next = base;
  function doubles(n) {
    const values = new Float64Array(memory.buffer, next, n);
    next += values.byteLength;
    return values;
  }
  const fluid = doubles(3 * size), proper = doubles(3 * size);
  const potential = doubles(size), acceleration = doubles(3 * size);
  const delta = [doubles(size), doubles(size), doubles(size)], totals = doubles(2);
  const offsets = doubles(3 * nodes), velocity = doubles(3 * nodes);
  const inverse = doubles(nodes);
  const centers = doubles(3 * capacity), pull = doubles(3 * capacity);
  const volume = doubles(capacity), drag = doubles(capacity);
  const lapse = doubles(capacity).fill(1), stretch = doubles(capacity).fill(1);
  next += 288 * capacity;
  const indices = new Uint32Array(memory.buffer, next, capacity);
  indices.set(buds);
  const invMass = 1 / spacing ** 3;

  function junctions(tree, roots, diagonal) {
    inverse.set(diagonal);
    const parents = new Uint32Array(memory.buffer, next + indices.byteLength, nodes);
    for (let i = roots; i < nodes; i++) parents[i] = tree[i].parent;
    return () => exports.junctions(offsets.byteOffset, inverse.byteOffset, parents.byteOffset, nodes, roots);
  }

  function react(dt, count, dissipated, dragTime) {
    const volumes = grid.volume;
    if (metric) potential.set(metric.potential);
    for (let k = 0; k < 3; k++) {
      fluid.set(grid.velocity[k], k * size);
      if (volumes) proper.set(volumes[k], k * size);
      if (metric) acceleration.set(metric.acceleration[k], k * size);
    }
    totals[0] = dissipated;
    totals[1] = dragTime;
    const h = exports.react(base, velocity.byteOffset, nodes, centers.byteOffset, capacity, count,
      dt, spacing, invMass, referenceMass, displacedMass, lightSpeed ** 2, !!metric, !!volumes);
    if (!(h > 0)) throw new RangeError('Invalid bud metric signature');
    return h;
  }

  function drift(count, h) {
    exports.drift(offsets.byteOffset, velocity.byteOffset, nodes, indices.byteOffset,
      lapse.byteOffset, stretch.byteOffset, count, h);
    grid.commit(h, delta);
  }

  return { offsets, velocity, centers, pull, volume, drag, lapse, stretch, totals, react, drift, junctions };
}

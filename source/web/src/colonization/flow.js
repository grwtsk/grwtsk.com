import { mappedCurves, writeCurve } from './curves.js';
import { createFluid } from './fluid.js';
import { branchSignals } from './signals.js';
import { budResonance, terminalDirection } from './resonance.js';
import { dragCoefficient, referenceMass, referenceRate, referenceTime, referenceViscosity, rotationalDecay } from './dynamics.js';

// With fixed density the mass scales as diameter cubed, Stokes drag
// as diameter and the tether's cross section as diameter squared.
// Dividing by drag leaves a relaxation time proportional to d² and
// an elastic return rate proportional to d. Units are normalized to
// one mean collision weight and one second.
const maxExtension = 0.2;
// Linearized static displacement under unit pressure, m₀ d² / K.
const referenceDeflection = referenceTime / referenceRate;

// Implicit drag and a spring that stiffens as its extension approaches L.
// Solve |b| = r(1 + a/(1-r/L)) for r < L, without subtractive cancellation.
function integrate(offsets, velocity, j, u, d, tau, dt, viscosity) {
  const rate = referenceRate * d * (referenceViscosity / viscosity);
  const fraction = dt / (tau + dt);
  const a = dt * fraction * rate;
  let r2 = 0;
  for (let k = j; k < j + 3; k++) {
    const b = offsets[k] + dt * (velocity[k] + fraction * (u[k - j] - velocity[k]));
    velocity[k] = b;
    r2 += b * b;
  }
  const q = Math.sqrt(r2) / maxExtension;
  const factor = 2 / (1 + q + a + Math.sqrt((1 - q + a) ** 2 + 4 * q * a));
  let moving = false;
  for (let k = j; k < j + 3; k++) {
    const next = velocity[k] * factor;
    velocity[k] = (next - offsets[k]) / dt;
    offsets[k] = next;
    if (Math.abs(next) > 1e-9 || Math.abs(velocity[k]) > 1e-9) moving = true;
  }
  return moving;
}

// Minimize the sum of squared differences of neighboring displacements.
// A tree admits exact elimination in reverse birth order and a forward
// substitution. Root and bud positions are boundary data. The topology
// never changes, so the diagonal factors only need to be computed once.
function junctions({ nodes, roots }, signals) {
  const inverse = new Float64Array(nodes.length);
  for (let i = nodes.length - 1; i >= roots; i--) {
    if (!signals[i].leaf) inverse[i] = 1 / (1 + inverse[i]);
    inverse[nodes[i].parent] += 1 - inverse[i];
  }
  return offsets => {
    for (let i = roots; i < nodes.length; i++) {
      if (inverse[i]) offsets.fill(0, 3 * i, 3 * i + 3);
    }
    for (let i = nodes.length - 1; i >= roots; i--) {
      const parent = nodes[i].parent;
      if (parent < roots) continue;
      const ratio = inverse[i] || 1;
      for (let k = 0; k < 3; k++) offsets[3 * parent + k] += ratio * offsets[3 * i + k];
    }
    for (let i = roots; i < nodes.length; i++) {
      if (!inverse[i]) continue;
      const parent = nodes[i].parent;
      for (let k = 0; k < 3; k++)
        offsets[3 * i + k] = inverse[i] * (offsets[3 * i + k] + offsets[3 * parent + k]);
    }
  };
}

export function rotationFlow(trace, { cells = 16, viscosity = referenceViscosity,
  fluid = createFluid({ cells, viscosity }) } = {}) {
  // An injected grid owns its viscosity, including for the bud reactions.
  viscosity = fluid.viscosity ?? viscosity;
  const { nodes, roots, weightUnit } = trace;
  const signals = branchSignals(trace);
  const buds = [], slot = new Int32Array(nodes.length).fill(-1);
  for (let i = roots; i < nodes.length; i++) if (signals[i].leaf) {
    slot[i] = buds.length;
    buds.push(i);
  }
  const offsets = new Float64Array(3 * nodes.length);
  const velocity = new Float64Array(offsets.length);
  const solve = junctions(trace, signals);
  const exchange = fluid.exchange(buds.length);
  const diameter = new Float64Array(buds.length), drag = new Float64Array(buds.length);
  const point = [0, 0, 0], u = [0, 0, 0], impulse = [0, 0, 0];
  const pressure = [0, 0, 0];
  const tip = new Float64Array(6), handles = new Float64Array(6);
  let version = 0, solved = 0, moving = false, partial, resonance;
  let dissipated = 0, dragTime = 0;

  // Convert kinetic and linearized spring energy into a displacement
  // amplitude. The inverse squared frequency is m/K = d times the
  // reference deflection in model units. No drawing pass is needed.
  function activity(node) {
    const d = diameter[slot[node]];
    if (!d) return 0;
    const j = 3 * node;
    let amplitude2 = 0;
    for (let k = j; k < j + 3; k++)
      amplitude2 += offsets[k] ** 2 + referenceDeflection * d * velocity[k] ** 2;
    const amplitude = Math.sqrt(amplitude2);
    return amplitude / (amplitude + referenceDeflection);
  }

  // Constrain the root vertices independently of the fluid. Boundary
  // motion propagates through the same junction solve as bud motion.
  function pin(positions) {
    if (positions.length !== 3 * roots) throw new RangeError('Expected one position per root');
    let changed = false;
    for (let i = 0; i < roots; i++) {
      for (let k = 0; k < 3; k++) {
        const j = 3 * i + k, value = positions[j] - nodes[i].position[k];
        if (offsets[j] !== value) changed = true;
        offsets[j] = value;
      }
    }
    if (changed) version++;
  }

  // The birth order makes the visible buds a prefix. Set their masses
  // from the same revealed volume as the drawn silhouettes.
  function reveal(cut) {
    let count = 0;
    for (const i of buds) {
      const edge = i - roots;
      const fraction = !cut || edge < cut.complete ? 1 : edge < cut.edges ? cut.growth : 0;
      if (!fraction) {
        offsets.fill(0, 3 * i, 3 * i + 3);
        velocity.fill(0, 3 * i, 3 * i + 3);
        continue;
      }
      const d = Math.cbrt(fraction * signals[i].weight / weightUnit);
      diameter[count] = d;
      drag[count] = dragCoefficient(viscosity) * d;
      count++;
    }
    diameter.fill(0, count);
    return count;
  }

  function couple(dt, count, cut, sounding, target) {
    moving = false;
    const growing = cut && buds[count - 1] - roots >= cut.complete;
    if (growing) {
      // Sample and return momentum at the actual moving Bézier tip.
      // Both renderers use this same subdivision of the displaced curve.
      solve(offsets);
      (partial ??= mappedCurves(trace)).refresh({ offsets });
    }
    for (let b = 0; b < count; b++) {
      const i = buds[b], edge = i - roots;
      if (growing && edge >= cut.complete) {
        writeCurve(partial.read(edge), cut.growth, tip, handles, 0);
        for (let k = 0; k < 3; k++) point[k] = tip[k + 3];
      } else {
        for (let k = 0; k < 3; k++) point[k] = nodes[i].position[k] + offsets[3 * i + k];
      }
      exchange.place(b, point, drag[b]);
    }

    const h = Math.min(dt, exchange.limit);
    for (let b = 0; b < count; b++) {
      const j = 3 * buds[b], d = diameter[b];
      const mass = referenceMass * d ** 3;
      exchange.gather(b, u);
      const x = u[0], y = u[1], z = u[2];
      if (sounding) resonance.excite(b, h, u);
      if (b === target) for (let k = 0; k < 3; k++) u[k] += pressure[k];
      if (integrate(offsets, velocity, j, u, d, mass / drag[b], h, viscosity)) moving = true;
      // Measure slip against the sampled fluid, before the pressure
      // terms. Weight by actual drag and time, including every substep.
      dissipated += h * drag[b] * ((x - velocity[j]) ** 2 +
        (y - velocity[j + 1]) ** 2 + (z - velocity[j + 2]) ** 2);
      dragTime += h * drag[b];
      // Pressure and drag act equally and oppositely on the fluid.
      // The elastic force belongs to the branch.
      for (let k = 0; k < 3; k++) impulse[k] = h * drag[b] * (u[k] - velocity[j + k]);
      exchange.react(b, impulse);
    }
    exchange.commit(h);
    return h;
  }

  function advance(dt, angularVelocity, cut, spectrum, forecast) {
    if (!Number.isFinite(dt) || dt < 0 || angularVelocity?.length !== 3 ||
        !angularVelocity.every(Number.isFinite)) throw new RangeError('Invalid rotation step');
    dissipated = dragTime = 0;
    if (!dt) return false;
    const steps = Math.ceil(dt / fluid.maxStep), h = dt / steps;
    let changed = false, count, sounding = false, target = -1;
    if (spectrum) {
      count = reveal(cut);
      resonance ??= budResonance(trace, buds, viscosity);
      sounding = resonance.tune(spectrum, diameter, count);
    } else {
      resonance = undefined;
    }
    if (forecast?.strength > 0 && slot[forecast.node] >= 0) {
      count ??= reveal(cut);
      const b = slot[forecast.node];
      if (b < count) {
        target = b;
        // Divide the predicted force by drag, just as for sound. Adding
        // it before integration includes its reaction in the same impulse.
        const speed = referenceMass * diameter[b] ** 2 * Math.min(1, forecast.strength) / drag[b];
        terminalDirection(trace, forecast.node, pressure);
        for (let k = 0; k < 3; k++) pressure[k] *= speed;
      }
    }
    for (let sub = 0; sub < steps; sub++) {
      const driven = fluid.step(h, angularVelocity);
      if (!driven && !moving && !sounding && target < 0) break;
      count ??= reveal(cut);
      if (!count) moving = false;
      else {
        let left = h;
        while (left > 0) left -= couple(left, count, cut, sounding, target);
      }
      changed = true;
    }
    if (changed) version++;
    return changed;
  }

  return {
    advance, activity, pin, viscosity, releaseTime: rotationalDecay(trace, signals, viscosity),
    get slip() { return dragTime ? Math.sqrt(dissipated / dragTime) : 0; },
    get version() { return version; },
    get offsets() {
      if (solved !== version) {
        solve(offsets);
        solved = version;
      }
      return offsets;
    },
  };
}

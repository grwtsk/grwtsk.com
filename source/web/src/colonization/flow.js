import { junctions, mappedCurves, terminalDirection, writeCurve } from './curves.js';
import { createFluid } from './fluid.js';
import { createBudExchange } from './bud-exchange.js';
import { cloudViscosity, createContacts, phaseVelocities, softening } from './accretion.js';
import { gravityWindow } from './gravity.js';
import { createMutualGravity } from './mutual-gravity.js';
import { createSphereFlow } from './sphere-flow.js';
import { createSpacetime } from './spacetime.js';
import { branchSignals } from './signals.js';
import { budVolume, displacedMass, dragCoefficient, referenceMass, referenceRate, referenceTime,
  referenceViscosity, rotationalDecay, transportBud } from './dynamics.js';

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
function integrate(offsets, velocity, j, u, d, tau, dt, viscosity, beta) {
  const rate = referenceRate * d * (referenceViscosity / viscosity);
  const fraction = dt / (tau + dt);
  const a = dt * fraction * rate;
  // dt is proper time. Offset is a coordinate length, β times it is the
  // local length used by the spring. Velocity is measured locally.
  const travel = dt / beta;
  let r2 = 0;
  for (let k = j; k < j + 3; k++) {
    const b = offsets[k] + travel * (velocity[k] + fraction * (u[k - j] - velocity[k]));
    velocity[k] = b;
    r2 += b * b;
  }
  const q = beta * Math.sqrt(r2) / maxExtension;
  const factor = 2 / (1 + q + a + Math.sqrt((1 - q + a) ** 2 + 4 * q * a));
  let moving = false;
  for (let k = j; k < j + 3; k++) {
    const next = velocity[k] * factor;
    velocity[k] = (next - offsets[k]) / travel;
    offsets[k] = next;
    if (Math.abs(next) > 1e-9 || Math.abs(velocity[k]) > 1e-9) moving = true;
  }
  return moving;
}

export function rotationFlow(trace, { cells = 16, viscosity, spin, axialSpeed, marks, responses, freeFall = false, phaseCurrent,
  createResonance, gravityStrength = 0, gravityFilter = trace.quantizedMass ? gravityWindow() : undefined,
  fluid } = {}) {
  const { nodes, roots } = trace;
  const signals = branchSignals(trace);
  const buds = [], slot = new Int32Array(nodes.length).fill(-1);
  for (let i = roots; i < nodes.length; i++) if (signals[i].leaf) {
    slot[i] = buds.length;
    buds.push(i);
  }
  if (freeFall && (spin !== undefined || axialSpeed !== undefined)) throw new RangeError('Unexpected current');
  if (freeFall && viscosity === undefined && gravityStrength > 0) {
    const total = buds.reduce((sum, i) => sum + referenceMass * budVolume(trace, signals[i].weight), 0);
    if (total) viscosity = cloudViscosity(total, gravityStrength);
  }
  fluid ??= createFluid({ cells, viscosity, spin, axialSpeed, gravityStrength, gravityFilter });
  viscosity = fluid.viscosity ?? viscosity ?? referenceViscosity;
  const exchange = fluid.exchange(buds.length);
  const point = [0, 0, 0], u = [0, 0, 0], impulse = [0, 0, 0];
  const pressure = [0, 0, 0];
  const gravity = fluid.gravity, acceleration = [0, 0, 0];
  // Keep the filtered grid for the metric and the fluid. The live
  // mechanical force instead acts along actual pair separations, to
  // avoid a torque from the preferred directions of the mesh.
  const mutual = freeFall && gravity && createMutualGravity(buds.length, gravity.strength, softening);
  const contacts = mutual && createContacts(buds, nodes);
  const metric = gravity && (responses || trace.quantizedMass) &&
    createSpacetime(gravity, responses && buds.map(i => responses(trace.votes[i])));
  const batch = mutual && exchange.grid &&
    createBudExchange(exchange.grid, buds, nodes.length, fluid.spacing, metric);
  const solve = junctions(trace, batch?.junctions);
  const offsets = batch?.offsets ?? new Float64Array(3 * nodes.length);
  const velocity = batch?.velocity ?? new Float64Array(offsets.length);
  const diameter = new Float64Array(buds.length), drag = batch?.drag ?? new Float64Array(buds.length);
  const volume = batch?.volume ?? new Float64Array(buds.length);
  const masses = mutual && new Float64Array(buds.length);
  const pull = mutual && (batch?.pull ?? new Float64Array(3 * buds.length));
  const initial = mutual && phaseCurrent !== undefined && phaseVelocities(trace, buds,
    buds.map(i => referenceMass * budVolume(trace, signals[i].weight)), marks, phaseCurrent, mutual);
  if (initial) velocity.set(initial);
  const sphere = marks && createSphereFlow(marks);
  const diagonal = [0, 0, 0, 0], lapse = batch?.lapse ?? new Float64Array(buds.length).fill(1);
  const stretch = batch?.stretch ?? new Float64Array(buds.length).fill(1);
  const source = metric ?? gravity;
  let initialized = false, surface;
  const centers = gravity && (batch?.centers ?? new Float64Array(3 * buds.length));
  let fieldVersion = -1, fieldComplete, fieldEdges, fieldGrowth;
  const tip = new Float64Array(6), handles = new Float64Array(6);
  let version = 0, solved = 0, moving = false, partial, partialVersion = -1, resonance;
  let latestCut, advancedCut, advancedVersion;
  let disk, mapped, mappedVersion = -1;
  let dissipated = 0, dragTime = 0, stopped = false;

  // Remove kinetic energy, leaving the displaced tips, root constraints
  // and metric history intact. A stretched tether can relax on resume.
  function stop() {
    stopped = true;
    setDisk();
    fluid.stop?.();
    velocity.fill(0);
    pressure.fill(0);
    resonance = undefined;
    dissipated = dragTime = 0;
  }

  // Convert kinetic and linearized spring energy into a displacement
  // amplitude. The inverse squared frequency is m/K = d times the
  // reference deflection in model units. No drawing pass is needed.
  function activity(node) {
    if (stopped) return 0;
    const d = diameter[slot[node]];
    if (!d) return 0;
    const j = 3 * node;
    let amplitude2 = 0;
    for (let k = j; k < j + 3; k++)
      amplitude2 += (freeFall ? 0 : (stretch[slot[node]] * offsets[k]) ** 2) + referenceDeflection * d * velocity[k] ** 2;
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

  function setSphere(radius) {
    surface = sphere.at(radius);
    pin(surface);
  }

  // A map can capture the new orbit axis and speed in mutable state.
  // Reusing it still invalidates the previous geometry and mass field.
  function setDisk(map) {
    if (freeFall && map) throw new RangeError('Unexpected disk deformation');
    if (!map && !disk) return;
    disk = map;
    version++;
  }

  // Keep spring extension in material coordinates. The fluid, gravity
  // and renderer share the transformed tips and the pinned sphere.
  function worldOffsets(joints) {
    let out = offsets;
    if (disk) {
      out = mapped ??= new Float64Array(offsets.length);
      if (mappedVersion !== version) {
        for (let j = 0; j < 3 * roots; j++) out[j] = offsets[j];
        for (const i of buds) {
          const p = nodes[i].position, j = 3 * i;
          disk(p[0] + offsets[j], p[1] + offsets[j + 1], p[2] + offsets[j + 2], out, j);
          for (let k = 0; k < 3; k++) out[j + k] -= p[k];
        }
        mappedVersion = version;
      }
    }
    if (joints && solved !== version) {
      solve(out);
      solved = version;
    }
    return out;
  }

  function revealedFraction(i, cut) {
    const edge = i - roots;
    return !cut || edge < cut.complete ? 1 : edge < cut.edges ? cut.growth : 0;
  }

  // The birth order makes the visible buds a prefix. Set their masses
  // from the same revealed volume as the drawn silhouettes.
  let grown = false;
  function reveal(cut) {
    // After growth the same diameters, masses and drag apply until rewind.
    const full = !cut || cut.complete >= nodes.length - roots;
    if (grown && full) return buds.length;
    grown = false;
    let count = 0, cleared = false;
    for (const i of buds) {
      const fraction = revealedFraction(i, cut);
      if (!fraction) {
        // Only a rewind can hide an already active tip. Leave the birth
        // velocities of future buds untouched between physics steps.
        if (!diameter[slot[i]]) continue;
        const j = 3 * i;
        if (offsets[j] || offsets[j + 1] || offsets[j + 2]) cleared = true;
        offsets.fill(0, j, j + 3);
        for (let k = j; k < j + 3; k++) velocity[k] = initial ? initial[k] : 0;
        continue;
      }
      volume[count] = budVolume(trace, signals[i].weight, fraction);
      if (masses) masses[count] = referenceMass * volume[count];
      const d = Math.cbrt(volume[count]);
      diameter[count] = d;
      drag[count] = dragCoefficient(viscosity) * d;
      count++;
    }
    if (cleared) version++;
    diameter.fill(0, count);
    grown = full;
    return count;
  }

  // Both renderers use this same subdivision of the displaced Bézier.
  // Only its controls depend on geometry. A new cut can reuse them.
  function tipPosition(i, cut, world) {
    const edge = i - roots;
    if (cut && edge >= cut.complete) {
      if (partialVersion !== version) {
        (partial ??= mappedCurves(trace)).refresh({ offsets: world });
        partialVersion = version;
      }
      writeCurve(partial.read(edge), cut.growth, tip, handles, 0);
      for (let k = 0; k < 3; k++) point[k] = tip[k + 3];
    } else {
      for (let k = 0; k < 3; k++) point[k] = nodes[i].position[k] + world[3 * i + k];
    }
  }

  // Write world xyz and the local projected fluid velocity (including
  // the background vortex). Exchange centers predate the last impulse,
  // so read the current geometry even before the next gravity solve.
  // A caller can supply a new reveal cut before stepping or on replay.
  function readOrbit(i, out, cut = latestCut) {
    const fraction = slot[i] >= 0 ? revealedFraction(i, cut) : 0;
    if (!fraction) {
      out.fill(0);
      return 0;
    }
    tipPosition(i, cut, worldOffsets(cut && i - roots >= cut.complete));
    fluid.sample(point, u);
    for (let k = 0; k < 3; k++) {
      out[k] = point[k];
      out[k + 3] = u[k];
    }
    return referenceMass * budVolume(trace, signals[i].weight, fraction);
  }

  // The same moving positions supply mass, sample gravity, and
  // transfer momentum. A cut may also change while motion is paused.
  function locate(count, cut) {
    source?.begin();
    const growing = count && cut && buds[count - 1] - roots >= cut.complete;
    const world = count && worldOffsets(growing);
    const cloud = masses && source.cloud;
    for (let b = 0; b < count; b++) {
      tipPosition(buds[b], cut, world);
      if (gravity) {
        centers[3 * b] = point[0];
        centers[3 * b + 1] = point[1];
        centers[3 * b + 2] = point[2];
        if (!cloud) source.deposit(point[0], point[1], point[2], referenceMass * volume[b]);
      } else exchange.place(b, point, drag[b]);
    }
    if (gravity) {
      if (cloud) cloud(centers, masses, count);
      gravity.solve();
      if (metric && !initialized) {
        metric.reset();
        initialized = true;
      }
      fieldVersion = version;
      fieldComplete = cut?.complete;
      fieldEdges = cut?.edges;
      fieldGrowth = cut?.growth;
    }
  }

  function current(cut) {
    return fieldVersion === version && fieldComplete === cut?.complete &&
      fieldEdges === cut?.edges && fieldGrowth === cut?.growth;
  }

  // The camera needs the field at the end of a time step, including
  // on the first frame, when replaying and with reduced motion enabled.
  function gravityAt(cut) {
    latestCut = cut;
    if (gravity && !current(cut)) locate(reveal(cut), cut);
    return gravity;
  }

  function opticalField(cut) {
    // The optical metric has already advanced for this exact cut. Do not
    // redeposit every particle into the instantaneous grid just to return
    // the delayed field. The next force solve still locates its own mass.
    if (metric && cut === advancedCut && version === advancedVersion) return metric;
    const field = gravityAt(cut);
    return metric ?? field;
  }

  function react(dt, count, sounding, target) {
    if (gravity) {
      for (let b = 0; b < count; b++) {
        for (let k = 0; k < 3; k++) point[k] = centers[3 * b + k];
        if (metric) {
          metric.tensor(point[0], point[1], point[2], diagonal);
          if (!(diagonal[0] < 0 && diagonal[1] > 0)) throw new RangeError('Invalid bud metric signature');
          lapse[b] = Math.sqrt(-diagonal[0]);
          stretch[b] = Math.sqrt(diagonal[1]);
        }
        exchange.place(b, point, lapse[b] * drag[b]);
      }
    }
    const h = Math.min(dt, exchange.limit);
    for (let b = 0; b < count; b++) {
      const j = 3 * buds[b], d = diameter[b];
      const mass = referenceMass * volume[b], proper = h * lapse[b];
      exchange.gather(b, u);
      const x = u[0], y = u[1], z = u[2];
      if (sounding) resonance.excite(b, h, u);
      if (b === target) for (let k = 0; k < 3; k++) u[k] += pressure[k];
      // Subtract the pressure force on the displaced fluid volume.
      // Drag and applied pressure react on the grid.
      const ux = u[0], uy = u[1], uz = u[2];
      if (gravity) {
        const q = 3 * b;
        if (metric) {
          metric.sample(centers[q], centers[q + 1], centers[q + 2], acceleration);
          transportBud(velocity, j, acceleration, proper / stretch[b], stretch[b] ** 2);
        }
        if (mutual) {
          for (let k = 0; k < 3; k++) acceleration[k] = pull[q + k];
        } else gravity.sample(centers[q], centers[q + 1], centers[q + 2], acceleration);
        // The isolated tree gives a momentum kick per coordinate time.
        // Apply both halves of a pair over the same interval. Drag uses
        // proper time and pressure still accounts for displaced fluid.
        const load = (mass - displacedMass * volume[b]) / ((mutual ? lapse[b] : stretch[b]) * drag[b]);
        for (let k = 0; k < 3; k++) u[k] += load * acceleration[k];
      }
      if (mutual) {
        // Implicit Stokes drag on a freely moving bud. Delay the drift
        // until contact impulses have been exchanged across the cloud.
        const fraction = proper * drag[b] / (mass + proper * drag[b]);
        for (let k = 0; k < 3; k++) velocity[j + k] += fraction * (u[k] - velocity[j + k]);
      } else if (integrate(offsets, velocity, j, u, d, mass / drag[b], proper, viscosity, stretch[b])) moving = true;
      // Measure slip against the sampled fluid, before the pressure
      // terms. Weight by actual drag and time, including every substep.
      dissipated += proper * drag[b] * ((x - velocity[j]) ** 2 +
        (y - velocity[j + 1]) ** 2 + (z - velocity[j + 2]) ** 2);
      dragTime += proper * drag[b];
      // Pressure and drag act equally and oppositely on the fluid.
      // The elastic force belongs to the branch.
      impulse[0] = proper * drag[b] * (ux - velocity[j]);
      impulse[1] = proper * drag[b] * (uy - velocity[j + 1]);
      impulse[2] = proper * drag[b] * (uz - velocity[j + 2]);
      exchange.react(b, impulse);
    }
    return h;
  }

  function couple(dt, count, cut, sounding, target) {
    moving = false;
    if (!gravity || !current(cut)) locate(count, cut);
    if (mutual) mutual(centers, masses, count, pull);
    if (gravity) fieldVersion = -1;
    const h = batch ? batch.react(dt, count, dissipated, dragTime) : react(dt, count, sounding, target);
    if (mutual) contacts(centers, masses, diameter, stretch, lapse, velocity, count, h);
    // Exchange can subdivide one frame several times before publication.
    solved = mappedVersion = partialVersion = -1;
    if (batch) {
      dissipated = batch.totals[0];
      dragTime = batch.totals[1];
      batch.drift(count, h);
      return h;
    }
    if (mutual) {
      for (let b = 0; b < count; b++) {
        const j = 3 * buds[b], travel = h * lapse[b] / stretch[b];
        for (let k = j; k < j + 3; k++) offsets[k] += travel * velocity[k];
      }
    }
    exchange.commit(h);
    return h;
  }

  function advance(dt, angularVelocity, cut, spectrum, forecast, running = true) {
    if (freeFall && (angularVelocity !== undefined || spectrum || forecast))
      throw new RangeError('Unexpected external drive');
    if (!Number.isFinite(dt) || dt < 0 || (angularVelocity !== undefined &&
        (angularVelocity?.length !== 3 || !angularVelocity.every(Number.isFinite))))
      throw new RangeError('Invalid rotation step');
    latestCut = cut;
    dissipated = dragTime = 0;
    if (!dt) return false;
    stopped = false;
    const steps = Math.ceil(dt / fluid.maxStep), h = dt / steps;
    let changed = false, count, sounding = false, target = -1;
    // Only offline experiments inject a frequency response model.
    if (spectrum && createResonance) {
      count = reveal(cut);
      resonance ??= createResonance(trace, buds, viscosity);
      sounding = resonance.tune(spectrum, diameter, count);
    } else {
      resonance = undefined;
    }
    if (forecast?.strength > 0 && slot[forecast.node] >= 0) {
      count ??= reveal(cut);
      const b = slot[forecast.node];
      if (b < count) {
        target = b;
        // Divide the predicted force by drag. Applying it before
        // integration includes its reaction in the same impulse.
        const speed = referenceMass * diameter[b] ** 2 * Math.min(1, forecast.strength) / drag[b];
        terminalDirection(trace, forecast.node, pressure);
        for (let k = 0; k < 3; k++) pressure[k] *= speed;
      }
    }
    for (let sub = 0; sub < steps; sub++) {
      // Advect with the last completed metric. Refresh it after the
      // mass and drag exchange before transporting roots and drawing.
      if (metric && !initialized) gravityAt(cut);
      const driven = fluid.step(h, angularVelocity, running, metric);
      if (!gravity && !surface && !driven && !moving && !sounding && target < 0) break;
      count ??= reveal(cut);
      if (!count) {
        moving = false;
        if (gravity && !current(cut)) locate(0, cut);
      } else {
        let left = h;
        while (left > 0) left -= couple(left, count, cut, sounding, target);
      }
      // Only a simulation step consumes response time. Camera redraws,
      // pause and reduced motion leave the metric and root directions alone.
      metric?.advance(h);
      if (surface) {
        sphere.advance(h, fluid, metric?.rate);
        pin(surface);
      }
      changed = true;
    }
    if (changed) {
      advancedCut = cut;
      advancedVersion = ++version;
    }
    return changed;
  }

  return {
    advance, stop, activity, pin, setSphere, setDisk, viscosity, gravityAt, opticalField,
    readOrbit, gridSpacing: fluid.spacing,
    releaseTime: rotationalDecay(trace, signals, viscosity),
    // Camera flicks keep their original feel in the dilute medium.
    cameraDecay: rotationalDecay(trace, signals, referenceViscosity),
    get slip() { return dragTime ? Math.sqrt(dissipated / dragTime) : 0; },
    get version() { return version; },
    get offsets() { return worldOffsets(true); },
  };
}

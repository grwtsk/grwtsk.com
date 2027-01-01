import { referenceDiameter, referenceTime, referenceViscosity } from './dynamics.js';

export const softening = Math.sqrt((referenceDiameter / 2) ** 2 + referenceViscosity * referenceTime);

// Initial conditions only. Map the prime phases into the cloud by taking
// the real and imaginary dipoles of the mass distribution. Their oriented
// area is invariant under a common phase shift and follows a rotated cloud.
export function phaseVelocities(trace, buds, masses, marks, current, gravity) {
  const initial = new Float64Array(3 * trace.nodes.length);
  if (!Number.isFinite(current) || Math.abs(current) > 1) throw new RangeError('Invalid zero current');
  if (!current) return initial;
  const phases = new Map(marks.map(p => [p.prime, p]));
  const n = buds.length, xyz = new Float64Array(3 * n), g = xyz.slice();
  const center = [0, 0, 0], real = [0, 0, 0], imag = [0, 0, 0];
  let total = 0;
  for (const [b, i] of buds.entries()) {
    const p = trace.nodes[i].position;
    xyz.set(p, 3 * b);
    for (let k = 0; k < 3; k++) center[k] += masses[b] * p[k];
    total += masses[b];
  }
  if (!total) return initial;
  for (let k = 0; k < 3; k++) center[k] /= total;
  for (const [b, i] of buds.entries()) {
    let re = 0, im = 0, weight = 0;
    for (const vote of trace.votes[i]) {
      const phase = phases.get(vote.label);
      re += vote.weight * phase.x;
      im += vote.weight * phase.y;
      weight += vote.weight;
    }
    for (let k = 0; k < 3; k++) {
      const moment = masses[b] * (xyz[3 * b + k] - center[k]) / weight;
      real[k] += re * moment;
      imag[k] += im * moment;
    }
  }
  const axis = real.map((_, k) => real[(k + 1) % 3] * imag[(k + 2) % 3] - real[(k + 2) % 3] * imag[(k + 1) % 3]);
  const length = Math.hypot(...axis);
  if (length <= Number.EPSILON * total ** 2) return initial;
  for (let k = 0; k < 3; k++) axis[k] /= length;
  // Use the signed zero current J to choose a sub-virial spin at birth.
  // 2 T_rot / |sum m r.g| = |J|. Reversing J reverses the initial spin.
  gravity(xyz, masses, n, g);
  let inertia = 0, binding = 0;
  for (const [b, i] of buds.entries()) {
    const x = xyz[3 * b] - center[0], y = xyz[3 * b + 1] - center[1], z = xyz[3 * b + 2] - center[2];
    const j = 3 * i;
    initial[j] = axis[1] * z - axis[2] * y;
    initial[j + 1] = axis[2] * x - axis[0] * z;
    initial[j + 2] = axis[0] * y - axis[1] * x;
    inertia += masses[b] * (initial[j] ** 2 + initial[j + 1] ** 2 + initial[j + 2] ** 2);
    binding -= masses[b] * (x * g[3 * b] + y * g[3 * b + 1] + z * g[3 * b + 2]);
  }
  const rate = inertia > 0 ? Math.sign(current) * Math.sqrt(Math.abs(current) * Math.max(0, binding) / inertia) : 0;
  for (let j = 0; j < initial.length; j++) initial[j] *= rate;
  return initial;
}

// Set the viscous diffusion length over one orbital period at unit
// radius to one mean bud diameter. This sets no speed or direction.
export function cloudViscosity(mass, strength) {
  const frequency = Math.sqrt(strength * mass) / (2 * Math.PI);
  return Math.min(referenceViscosity, referenceDiameter ** 2 * frequency);
}

// Frictionless, inelastic contacts between finite buds. Limit just the
// approaching component of relative velocity to the available gap per
// step. Resolve excess compression over the reference relaxation time.
// Impulses are central, equal and opposite. No plane, orbit
// center or target velocity is used.
export function createContacts(buds, nodes) {
  const n = buds.length, next = new Int32Array(n);
  const mask = (1 << Math.ceil(Math.log2(8 * n + 1))) - 1;
  const head = new Int32Array(mask + 1);
  const radius = new Float64Array(n), reach = new Float64Array(n);
  const order = new Int32Array(n);
  const cell = 2 * referenceDiameter;
  const hash = (x, y, z) => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & mask;
  // Keep a list of nearby pairs for the successive impulse sweeps.
  let pairs = new Float64Array(8 * Math.max(1, 6 * n));

  return function resolve(centers, mass, diameter, stretch, lapse, velocity, count, dt) {
    for (let i = 0; i < count; i++) {
      const j = 3 * buds[i];
      radius[i] = 0.5 * referenceDiameter * diameter[i] / stretch[i];
      const speed = Math.sqrt(velocity[j] ** 2 + velocity[j + 1] ** 2 + velocity[j + 2] ** 2);
      reach[i] = radius[i] + dt * speed;
      order[i] = i;
    }
    // Visit shorter trajectories first. A single fast infaller should
    // expand its own search, not the neighborhood of every other bud.
    order.subarray(0, count).sort((i, j) => reach[i] - reach[j]);
    head.fill(-1);
    let end = 0;
    for (let rank = 0; rank < count; rank++) {
      const i = order[rank];
      const span = reach[i] + reach[order[Math.max(0, rank - 1)]];
      const x = centers[3 * i], y = centers[3 * i + 1], z = centers[3 * i + 2];
      const a = Math.floor(x / cell), b = Math.floor(y / cell), c = Math.floor(z / cell);
      const ex = Math.floor((x + span) / cell), ey = Math.floor((y + span) / cell), ez = Math.floor((z + span) / cell);
      for (let u = Math.floor((x - span) / cell); u <= ex; u++)
        for (let v = Math.floor((y - span) / cell); v <= ey; v++)
          for (let w = Math.floor((z - span) / cell); w <= ez; w++) {
            for (let k = head[hash(u, v, w)]; k >= 0; k = next[k]) {
              const dx = centers[3 * k] - x, dy = centers[3 * k + 1] - y, dz = centers[3 * k + 2] - z;
              const d2 = dx * dx + dy * dy + dz * dz;
              if (!d2 || d2 > (reach[i] + reach[k]) ** 2) continue;
              // Filter hash aliases, including aliases of nearby cells.
              if (Math.floor(centers[3 * k] / cell) !== u || Math.floor(centers[3 * k + 1] / cell) !== v ||
                  Math.floor(centers[3 * k + 2] / cell) !== w) continue;
              const d = Math.sqrt(d2);
              let gap = d - radius[i] - radius[k];
              if (gap < 0) {
                // A few reference tips already overlap. Only compression
                // acquired during collapse can supply a restoring impulse.
                const p = nodes[buds[i]].position, q = nodes[buds[k]].position;
                const rest = Math.sqrt((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2);
                gap = Math.max(gap, d - rest);
              }
              const j = 3 * buds[i], l = 3 * buds[k];
              const speed = ((velocity[j] - velocity[l]) * dx + (velocity[j + 1] - velocity[l + 1]) * dy +
                (velocity[j + 2] - velocity[l + 2]) * dz) / d;
              const travel = dt * 0.5 * (lapse[i] / stretch[i] + lapse[k] / stretch[k]);
              if (gap > 0 && speed * travel < gap) continue;
              if (end === pairs.length) {
                const larger = new Float64Array(2 * end);
                larger.set(pairs);
                pairs = larger;
              }
              pairs[end++] = j;
              pairs[end++] = l;
              pairs[end++] = dx / d;
              pairs[end++] = dy / d;
              pairs[end++] = dz / d;
              pairs[end++] = gap / (gap < 0 ? Math.max(travel, referenceTime) : travel);
              pairs[end++] = mass[k] / (mass[i] + mass[k]);
              pairs[end++] = mass[i] / (mass[i] + mass[k]);
            }
          }
      const bucket = hash(a, b, c);
      next[i] = head[bucket];
      head[bucket] = i;
    }
    for (let pass = 0; pass < 8; pass++) {
      let peak = 0;
      for (let p = 0; p < end; p += 8) {
        const t = pass & 1 ? end - p - 8 : p;
        const j = pairs[t], k = pairs[t + 1], x = pairs[t + 2], y = pairs[t + 3], z = pairs[t + 4];
        const closing = (velocity[j] - velocity[k]) * x + (velocity[j + 1] - velocity[k + 1]) * y +
          (velocity[j + 2] - velocity[k + 2]) * z - pairs[t + 5];
        if (closing <= 0) continue;
        peak = Math.max(peak, closing);
        const a = closing * pairs[t + 6], b = closing * pairs[t + 7];
        velocity[j] -= a * x;
        velocity[j + 1] -= a * y;
        velocity[j + 2] -= a * z;
        velocity[k] += b * x;
        velocity[k + 1] += b * y;
        velocity[k + 2] += b * z;
      }
      if (peak < 1e-9) break;
    }
  };
}

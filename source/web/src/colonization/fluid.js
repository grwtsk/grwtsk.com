import { fluidStep, lightSpeed, referenceTime, referenceViscosity } from './dynamics.js';
import { metricGrid } from './fluid-projection.js';
import { createGravity } from './gravity.js';
import { macGrid } from './mac-grid.js';
import { poisson, width } from './poisson.js';
import { diffuseMetric } from './viscosity.js';

// Unit-density incompressible Navier–Stokes on a periodic MAC grid.
// Pressure is at each cell center. u, v, w live on its low x, y, z faces.
export function createFluid({ cells: n = 16, viscosity = referenceViscosity, spin,
  axialSpeed = spin === undefined ? 0 : 1, gravityStrength = 0, gravityFilter } = {}) {
  if (!Number.isInteger(n) || n < 4 || n > 64 || !Number.isFinite(viscosity) || viscosity <= 0)
    throw new RangeError('Expected 4 to 64 cells per axis and positive viscosity');
  if (spin !== undefined && !Number.isFinite(spin)) throw new RangeError('Expected a finite spin');
  if (!Number.isFinite(axialSpeed)) throw new RangeError('Expected a finite axial speed');
  const h = width / n, plane = n * n, size = n ** 3;
  // The grid stores the perturbation v to the prescribed vortex U.
  // In the unit ball U = (-ωy, ωx, J) exactly, even on a coarse grid.
  // Both supplied rates already include the signed current.
  // Taper each transverse coordinate separately to make the field C¹
  // periodic without introducing divergence. Axial translation is periodic.
  const driven = Boolean(spin || axialSpeed);
  let gate = Number(driven), restart = Infinity, epoch = 0;
  function twist(x) {
    if (!spin) return 0;
    x -= width * Math.floor(x / width + 0.5);
    const t = Math.max(0, (Math.abs(x) - 1) / (width / 2 - 1));
    return spin * x * (1 - t * t * (3 - 2 * t));
  }
  function background(point, out, j = 0) {
    const x = point[0];
    out[j] = gate ? -gate * twist(point[1]) : 0;
    out[j + 1] = gate ? gate * twist(x) : 0;
    out[j + 2] = gate ? gate * axialSpeed : 0;
  }
  const edge = Float64Array.from({ length: n }, (_, i) => twist(i * h - width / 2));
  const mid = edge.map((_, i) => twist((i + 0.5) * h - width / 2));
  const slope = edge.map((v, i) => (edge[(i + 1) % n] - v) / h);

  const vectors = (Type = Float64Array) => Array.from({ length: 3 }, () => new Type(size));
  const prev = vectors(Int32Array), next = vectors(Int32Array), center = vectors();
  const mac = n === 16 && !driven ? macGrid(h, viscosity) : null;
  const velocity = mac?.velocity ?? vectors(), advected = mac?.advected ?? vectors(), drive = vectors();
  const potential = mac?.potential ?? new Float64Array(size), solve = mac?.solve ?? poisson(n, h);
  let grid = mac, geometry;
  // The gravity window applies only to its own inverse Laplacian.
  // At unit fluid density, -grad(p) - grad(Phi) = -grad(p + Phi).
  // Project in that combined pressure. No standalone gradient survives
  // the incompressibility constraint, even when the sources move.
  const gravity = gravityStrength === 0 ? undefined :
    createGravity(n, gravityStrength, gravityFilter ? poisson(n, h, gravityFilter) : solve);
  const limit = Math.min(fluidStep, h * h / (6 * viscosity));
  let active = false, before = 0, elapsed = 0;

  for (let i = 0; i < size; i++) {
    for (let k = 0; k < 3; k++) {
      const stride = n ** k, j = Math.floor(i / stride) % n;
      prev[k][i] = i + (j === 0 ? n - 1 : -1) * stride;
      next[k][i] = i + (j === n - 1 ? 1 - n : 1) * stride;
      center[k][i] = (j + 0.5) * h - width / 2;
    }
    for (let k = 0; k < 3; k++) {
      const radius = Math.hypot(center[k][i] - h / 2, center[(k + 1) % 3][i], center[(k + 2) % 3][i]);
      const t = Math.min(1, Math.max(0, (1.2 - radius) / 0.3));
      drive[k][i] = 8 * t * t * (3 - 2 * t);
    }
  }

  // Periodic trilinear interpolation in index coordinates on one face lattice.
  const wrap = i => i - n * Math.floor(i / n);
  function interpolate(a, x, y, z) {
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
    const fx = x - i, fy = y - j, fz = z - k;
    const p = wrap(i) + n * wrap(j) + plane * wrap(k);
    const q = next[1][p], r = next[2][p], s = next[2][q];
    const px = a[p] + fx * (a[next[0][p]] - a[p]);
    const qx = a[q] + fx * (a[next[0][q]] - a[q]);
    const rx = a[r] + fx * (a[next[0][r]] - a[r]);
    const sx = a[s] + fx * (a[next[0][s]] - a[s]);
    return (1 - fz) * (px + fy * (qx - px)) + fz * (rx + fy * (sx - rx));
  }

  function sample(point, out) {
    if (mac) return mac.sample(point, out);
    const x = point[0] / h + (n - 1) / 2;
    const y = point[1] / h + (n - 1) / 2;
    const z = point[2] / h + (n - 1) / 2;
    background(point, out);
    out[0] += interpolate(velocity[0], x + 0.5, y, z);
    out[1] += interpolate(velocity[1], x, y + 0.5, z);
    out[2] += interpolate(velocity[2], x, y, z + 0.5);
    return out;
  }

  // Cell potential -> gradient of ψ=Φ/c² at a face between i and j.
  // Transverse components average the slopes in the two adjacent cells.
  const invC2 = 1 / lightSpeed ** 2, invLength = invC2 / h;
  function gradient(values, i, j, axis, face) {
    if (axis === face) return (values[i] - values[j]) * invLength;
    const lo = prev[axis], hi = next[axis];
    return ((values[hi[i]] - values[lo[i]]) + (values[hi[j]] - values[lo[j]])) * (invLength / 4);
  }

  // Backtrace each face using all three velocity components there. Average
  // the four surrounding faces for each transverse component of velocity.
  function transport(dt, values) {
    const [u, v, w] = velocity, [xp, yp, zp] = next;
    const axial = gate * axialSpeed;
    for (let k = 0; k < 3; k++) {
      const field = velocity[k], dest = advected[k], low = prev[k];
      for (let i = 0; i < size; i++) {
        const j = low[i];
        const vx = k === 0 ? u[i] : (u[i] + u[j] + u[xp[i]] + u[xp[j]]) / 4;
        const vy = k === 1 ? v[i] : (v[i] + v[j] + v[yp[i]] + v[yp[j]]) / 4;
        const vz = k === 2 ? w[i] : (w[i] + w[j] + w[zp[i]] + w[zp[j]]) / 4;
        // Backtrace v along a(U + v) and include -a(v · ∇)U.
        // The prescribed helix balances its own flat advection.
        const x = i % n, y = Math.floor(i / n) % n;
        const ux = vx - gate * (k === 1 ? edge[y] : mid[y]);
        const uy = vy + gate * (k === 0 ? edge[x] : mid[x]);
        const uz = vz + axial;
        const shear = k === 0 ? vy * slope[y] : k === 1 ? -vx * slope[x] : 0;
        let local = dt, bend = 0;
        if (values) {
          // W=U+v is local physical velocity, with spatial metric β²I.
          // Covariant transport of W/β adds |W|²∇logβ − W(W·∇logβ)
          // to the local acceleration. This is transverse to W.
          const twice = (values[i] + values[j]) * invC2, beta2 = 1 - twice;
          local *= geometry.rate[k][i];
          const gx = gradient(values, i, j, 0, k), gy = gradient(values, i, j, 1, k);
          const gz = gradient(values, i, j, 2, k);
          const along = ux * gx + uy * gy + uz * gz, speed2 = ux * ux + uy * uy + uz * uz;
          const component = k === 0 ? ux : k === 1 ? uy : uz;
          const normal = k === 0 ? gx : k === 1 ? gy : gz;
          bend = (component * along - speed2 * normal) / beta2;
        }
        const d = local / h;
        dest[i] = interpolate(field, x - d * ux, y - d * uy,
          Math.floor(i / plane) - d * uz) + local * (gate * shear + bend);
      }
    }
  }

  function diffuse(dt) {
    const alpha = viscosity * dt / (h * h);
    if (geometry) return diffuseMetric(advected, velocity, alpha, geometry, prev, next);
    const [xm, ym, zm] = prev, [xp, yp, zp] = next;
    for (let k = 0; k < 3; k++) {
      const v = advected[k], dest = velocity[k];
      for (let i = 0; i < size; i++)
        dest[i] = v[i] + alpha * (v[xm[i]] + v[xp[i]] + v[ym[i]] + v[yp[i]] + v[zm[i]] + v[zp[i]] - 6 * v[i]);
    }
  }

  // Only an explicitly prescribed rotation couples the grid to a motor.
  // Even a zero target brakes the fluid, so omit this term for free flow.
  function stir(dt, omega) {
    for (let k = 0; k < 3; k++) {
      const a = (k + 1) % 3, b = (k + 2) % 3;
      const dest = velocity[k], rate = drive[k];
      for (let i = 0; i < size; i++) {
        const target = omega[a] * center[b][i] - omega[b] * center[a][i];
        dest[i] += dt * rate[i] * (target - dest[i]);
      }
    }
  }

  function divergence(i) {
    return (velocity[0][next[0][i]] - velocity[0][i] +
      velocity[1][next[1][i]] - velocity[1][i] +
      velocity[2][next[2][i]] - velocity[2][i]) / h;
  }

  // Enforce the flux constraint with its matching pressure gradient.
  // The flat limit uses a single solve of Δ(dt p) = div(u*).
  function project(delta) {
    if (mac) {
      active = mac.project(Boolean(geometry), delta) > 1e-10;
      before = mac.before;
      return;
    }
    if (delta) for (let k = 0; k < 3; k++)
      for (let i = 0; i < size; i++) velocity[k][i] += delta[k][i];
    if (geometry) {
      const state = geometry.project(velocity, gate, potential);
      before = state.before;
      active = state.speed > 1e-10;
      return;
    }
    before = 0;
    for (let i = 0; i < size; i++) {
      potential[i] = divergence(i);
      before = Math.max(before, Math.abs(potential[i]));
    }
    solve(potential);
    let speed = 0;
    for (let k = 0; k < 3; k++) {
      const v = velocity[k], low = prev[k];
      for (let i = 0; i < size; i++) {
        v[i] -= (potential[i] - potential[low[i]]) / h;
        speed = Math.max(speed, Math.abs(v[i]));
      }
    }
    active = speed > 1e-10;
    // Sleep without deleting a small, but finite, deposited impulse.
  }

  // Leave the mass field alone. Only simulated time after a full stop
  // restores the prescribed helix, on the reference drag time scale.
  function stop() {
    for (const axis of velocity) axis.fill(0);
    for (const axis of advected) axis.fill(0);
    potential.fill(0);
    active = false;
    gate = restart = before = elapsed = 0;
    epoch++;
  }

  function step(dt, angularVelocity, running = true, metric) {
    if (!Number.isFinite(dt) || dt < 0 || (angularVelocity !== undefined &&
        (angularVelocity?.length !== 3 || !angularVelocity.every(Number.isFinite))))
      throw new RangeError('Invalid fluid step');
    if (!dt) return false;
    // Prescribed background and stirring are independent test inputs.
    const enabled = running && driven;
    const values = metric?.potential;
    // The metric stays fixed through transport, projection and all the
    // following batched drag reactions, including on an idle grid.
    if (values) grid ??= metricGrid(h, prev, next, mid, axialSpeed, solve);
    geometry = values ? grid.freeze(values) : null;
    const evolve = active || angularVelocity?.some(Boolean) || Boolean(enabled && values);
    const steps = evolve ? Math.ceil(dt / limit) : 1;
    elapsed = dt / steps;
    for (let s = 0; s < steps; s++) {
      if (enabled) restart += elapsed;
      gate = enabled ? -Math.expm1(-restart / referenceTime) : 0;
      if (!evolve) return enabled;
      if (mac) mac.evolve(elapsed, Boolean(geometry));
      else {
        transport(elapsed, geometry && values);
        diffuse(elapsed);
      }
      if (angularVelocity) stir(elapsed, angularVelocity);
      project();
    }
    return true;
  }

  // Freeze the background and one periodic trilinear stencil per bud
  // and component. Gather the perturbation from the projected grid,
  // then scatter the reaction through the stencil's exact transpose.
  // No bud sees another's reaction until the complete batch is committed.
  function exchange(capacity) {
    const index = new Int32Array(24 * capacity);
    const weight = new Float64Array(index.length);
    const scatter = new Float64Array(index.length);
    const drift = new Float64Array(3 * capacity);
    const load = vectors(), delta = vectors();
    const invMass = 1 / (h ** 3);
    let peak = 0, batchEpoch = epoch;

    // A pending exchange cannot return cached drift or apply an
    // impulse from before a stop, even if its caller kept the batch.
    function refresh() {
      if (batchEpoch === epoch) return;
      batchEpoch = epoch;
      drift.fill(0);
      weight.fill(0);
      scatter.fill(0);
      for (const field of [load, delta]) for (const axis of field) axis.fill(0);
      peak = 0;
    }

    function place(slot, point, drag) {
      refresh();
      background(point, drift, 3 * slot);
      const x = point[0] / h + (n - 1) / 2;
      const y = point[1] / h + (n - 1) / 2;
      const z = point[2] / h + (n - 1) / 2;
      for (let k = 0; k < 3; k++) {
        const a = x + (k === 0 ? 0.5 : 0);
        const b = y + (k === 1 ? 0.5 : 0);
        const c = z + (k === 2 ? 0.5 : 0);
        const i = Math.floor(a), j = Math.floor(b), l = Math.floor(c);
        const dx = a - i, dy = b - j, dz = c - l;
        const base = wrap(i) + n * wrap(j) + plane * wrap(l);
        const start = 24 * slot + 8 * k;
        for (let m = 0; m < 8; m++) {
          let face = m & 1 ? next[0][base] : base;
          if (m & 2) face = next[1][face];
          if (m & 4) face = next[2][face];
          const w = (m & 1 ? dx : 1 - dx) * (m & 2 ? dy : 1 - dy) * (m & 4 ? dz : 1 - dz);
          index[start + m] = face;
          weight[start + m] = w;
          // The same inverse proper face mass bounds the explicit drag
          // and turns its equal and opposite impulse into local velocity.
          scatter[start + m] = geometry ? w / geometry.volume[k][face] : w;
          load[k][face] += drag * scatter[start + m] * invMass;
          peak = Math.max(peak, load[k][face]);
        }
      }
    }

    function gather(slot, out) {
      refresh();
      for (let k = 0; k < 3; k++) {
        const start = 24 * slot + 8 * k;
        let value = drift[3 * slot + k];
        for (let m = start; m < start + 8; m++) value += weight[m] * velocity[k][index[m]];
        out[k] = value;
      }
      return out;
    }

    function react(slot, budImpulse) {
      refresh();
      for (let k = 0; k < 3; k++) {
        const start = 24 * slot + 8 * k;
        const change = -budImpulse[k] * invMass;
        for (let m = start; m < start + 8; m++) delta[k][index[m]] += scatter[m] * change;
      }
    }

    function apply(dt, impulses) {
      elapsed = dt;
      // The projection is orthogonal in the proper-volume inner product.
      project(impulses);
    }

    function commit(dt) {
      refresh();
      apply(dt, delta);
      for (let k = 0; k < 3; k++) {
        load[k].fill(0);
        delta[k].fill(0);
      }
      peak = 0;
    }

    // The batched free-fall exchange reads the same frozen field and
    // returns one complete pressure-projected reaction per substep.
    const grid = mac && { velocity, get volume() { return geometry?.volume ?? null; }, commit: apply };
    // The sum of each row of the face drag operator is its load. Bound
    // the explicit fluid step even when many particles occupy one cell.
    return { grid, place, gather, react, commit, get limit() { refresh(); return 1 / peak; } };
  }

  function diagnostics() {
    const axial = gate * axialSpeed;
    let after = geometry ? geometry.residual(velocity, gate) : 0;
    let energy = 0, volume = 0, pressure = 0, combined = 0;
    for (let i = 0; i < size; i++) {
      if (!geometry) after = Math.max(after, Math.abs(divergence(i)));
      const x = geometry ? geometry.volume[0][i] : 1;
      const y = geometry ? geometry.volume[1][i] : 1;
      const z = geometry ? geometry.volume[2][i] : 1;
      volume += (x + y + z) / 3;
      energy += x * (velocity[0][i] - gate * mid[Math.floor(i / n) % n]) ** 2 +
        y * (velocity[1][i] + gate * mid[i % n]) ** 2 + z * (velocity[2][i] + axial) ** 2;
      const effective = elapsed ? potential[i] / elapsed : 0;
      combined += effective ** 2;
      pressure += (effective - (gravity?.potential[i] ?? 0)) ** 2;
    }
    return { before, after, energy: energy / (2 * volume),
      rmsPressure: Math.sqrt(pressure / size), rmsProjectionPressure: Math.sqrt(combined / size) };
  }
  return { step, stop, sample, exchange, diagnostics, viscosity, gravity, spacing: h, maxStep: limit,
    faces: mac?.faces };
}

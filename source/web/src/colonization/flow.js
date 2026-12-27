// Axisymmetric incompressible swirl about a single axis, u_theta = r*w.
// The centripetal acceleration balances the radial pressure gradient.
// With bulk fluid initially at rest and angular boundary speed W(t), the
// integrated lag a = integral(W-w) satisfies
//   a_t = W + nu/r^3 * (r^3 a_r)_r,  a_r(0) = 0,  a(1) = 0.
// Use a conservative radial stencil and implicit Euler for viscosity.
function spinProfile(n, viscosity) {
  const lag = new Float64Array(n + 1);
  const lower = new Float64Array(n), upper = new Float64Array(n);
  const rhs = new Float64Array(n), factor = new Float64Array(n);
  let active = false;
  for (let i = 0; i < n; i++) {
    const left = Math.max(0, i - 0.5), right = i + 0.5;
    const mass = (right ** 4 - left ** 4) / 4;
    const flux = viscosity * n * n / mass;
    lower[i] = flux * left ** 3;
    upper[i] = flux * right ** 3;
  }

  function advance(h, speed) {
    if (!speed && !active) return false;
    // Eliminate the tridiagonal system in place. The last node stays fixed.
    for (let i = 0; i < n; i++) {
      const a = h * lower[i], b = h * upper[i];
      const pivot = 1 + a + b - (i ? a * factor[i - 1] : 0);
      factor[i] = b / pivot;
      rhs[i] = (lag[i] + h * speed + (i ? a * rhs[i - 1] : 0)) / pivot;
    }
    let change = 0, amplitude = 0;
    for (let i = n - 1; i >= 0; i--) {
      const value = rhs[i] + factor[i] * lag[i + 1];
      change = Math.max(change, Math.abs(value - lag[i]));
      amplitude = Math.max(amplitude, Math.abs(value));
      lag[i] = value;
    }
    active = amplitude > 1e-10;
    if (!active) lag.fill(0);
    return change > 1e-12;
  }

  function angle(radius) {
    const s = Math.min(n, radius * n);
    const i = Math.min(n - 1, Math.floor(s));
    return lag[i] + (s - i) * (lag[i + 1] - lag[i]);
  }
  return { advance, angle, get active() { return active; } };
}

// The sphere is the observation volume. Compose three signed cylindrical
// swirl solutions for changes of axis. Each map preserves volume, radius
// and the common origin. Mixed-axis pressure coupling is not modeled.
export function rotationFlow({ cells = 48, viscosity = 0.035 } = {}) {
  if (!Number.isInteger(cells) || cells < 2 || !Number.isFinite(viscosity) || viscosity <= 0)
    throw new RangeError('Expected at least two cells and positive viscosity');
  const profiles = Array.from({ length: 3 }, () => spinProfile(cells, viscosity));
  let version = 0;
  function advance(dt, angularVelocity) {
    if (!Number.isFinite(dt) || dt < 0 || angularVelocity.length !== 3 ||
        !angularVelocity.every(Number.isFinite)) throw new RangeError('Invalid rotation step');
    if (!dt) return false;
    const count = Math.ceil(dt * 120), h = dt / count;
    let changed = false;
    for (let j = 0; j < count; j++)
      for (let k = 0; k < 3; k++)
        if (profiles[k].advance(h, angularVelocity[k])) changed = true;
    if (changed) version++;
    return changed;
  }

  function map(point, out) {
    out[0] = point[0];
    out[1] = point[1];
    out[2] = point[2];
    for (let k = 0; k < 3; k++) {
      const profile = profiles[k];
      if (!profile.active) continue;
      const i = (k + 1) % 3, j = (k + 2) % 3;
      const a = out[i], b = out[j];
      const angle = profile.angle(Math.sqrt(a * a + b * b));
      const c = Math.cos(angle), s = Math.sin(angle);
      out[i] = a * c - b * s;
      out[j] = a * s + b * c;
    }
    return out;
  }

  return { advance, map, get version() { return version; } };
}

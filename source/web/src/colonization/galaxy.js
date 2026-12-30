import { referenceDiameter } from './dynamics.js';
import { branchSignals } from './signals.js';

// The phase of the mass quadrupole fixes the bar's axis modulo π.
// Measure it in the XY plane of the original vortex. Keep the reference
// tensor independent of playback, clipping and the order of contacts.
function barAngle(trace) {
  const signals = branchSignals(trace);
  let xxMinusYY = 0, twiceXY = 0;
  for (let i = trace.roots; i < trace.nodes.length; i++) {
    const { leaf, weight } = signals[i];
    if (!leaf) continue;
    const [x, y] = trace.nodes[i].position;
    xxMinusYY += weight * (x * x - y * y);
    twiceXY += weight * 2 * x * y;
  }
  return Math.atan2(twiceXY, xxMinusYY) / 2;
}

// A kinematic density wave, expressed in material coordinates to avoid
// accumulating distortion in the fluid or overwriting the growth trace.
export function createGalaxy(trace, spin) {
  const initial = barAngle(trace), handedness = Math.sign(spin) || 1;
  let axis, phase = initial;
  let scale, thickness, cosine, sine, core2, winding;

  function map(x, y, z, out, j) {
    const r2 = x * x + y * y;
    // Resolve the centre at one reference diameter. The two-fold
    // angular flow dψ/dλ = -sin(2ψ)/2 has tan ψ = exp(-λ) tan ψ₀.
    // Relax the torque in the core, where azimuth becomes undefined.
    const a = cosine * x + sine * y;
    const b = (cosine * y - sine * x) * (core2 + thickness * r2) / (core2 + r2);
    const length = r2 ? scale * Math.sqrt(r2 / (a * a + b * b)) : 0;
    // Fundamental logarithmic spiral across the resolved radial range.
    // Inner radii lead the rim. Softening keeps the winding finite at 0.
    const angle = phase + winding * Math.log((1 + core2) / (r2 + core2));
    const c = Math.cos(angle), s = Math.sin(angle);
    out[j] = length * (c * a - s * b);
    out[j + 1] = length * (s * a + c * b);
    out[j + 2] = scale * thickness * z;
  }

  function update(beta, radius, omega, dt) {
    if (!beta) {
      phase = initial;
      axis = undefined;
      return { thickness: 1 };
    }
    // Project signed angular travel onto the initial steering axis.
    // A reversal brakes the pattern without flipping its winding.
    const speed = Math.hypot(...omega);
    if (speed && !axis) axis = omega.map(v => v / speed);
    if (axis) phase = (phase + dt * (axis[0] * omega[0] + axis[1] * omega[1] + axis[2] * omega[2])) % (2 * Math.PI);
    cosine = Math.cos(phase);
    sine = Math.sin(phase);
    const q = beta * beta;
    // Split the squared speed budget between rotation and vertical
    // dispersion. One bud diameter supplies the finite disk scale height.
    scale = 1 + q * (radius - 1);
    core2 = (referenceDiameter / radius) ** 2;
    thickness = Math.sqrt(1 - q + q * core2 / (1 + core2));
    winding = handedness * q * 2 * Math.PI / Math.log1p(1 / core2);
    return { map, thickness };
  }
  return { update };
}

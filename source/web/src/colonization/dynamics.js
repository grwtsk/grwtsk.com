// Unit-density fluid. The reference bud has the mean collision weight,
// a diameter of half a growth step and an 80 ms Stokes relaxation time.
export const referenceViscosity = 0.035;
export const referenceTime = 0.08;
export const fluidStep = 1 / 60;
export const referenceRate = 3.5;
export const referenceDiameter = 0.025;
export const dragCoefficient = viscosity => 3 * Math.PI * viscosity * referenceDiameter;
export const referenceMass = referenceTime * dragCoefficient(referenceViscosity);
// The density of the displaced fluid is one in these units.
export const displacedMass = Math.PI * referenceDiameter ** 3 / 6;
// One unit of gravitational strength, with light crossing the unit
// observation radius in one reference drag time. These are scene units.
export const gravityStrength = 1;
export const lightSpeed = 1 / referenceTime;

// A shared collision pair supplies one mass unit m₀ / weightUnit.
// Reveal whole pairs in order. The first one arrives as the tip emerges.
// Continuous input fields can still use fractional weights.
export function budVolume({ weightUnit, quantizedMass }, weight, growth = 1) {
  if (!quantizedMass) return growth * weight / weightUnit;
  if (!Number.isSafeInteger(weight) || weight <= 0 || !Number.isFinite(weightUnit) || weightUnit <= 0 ||
      !(growth >= 0 && growth <= 1))
    throw new RangeError('Expected a positive collision count, mass scale and valid reveal fraction');
  return Math.ceil(growth * weight) / weightUnit;
}

// Local orthonormal velocity on a frozen conformal slice. With
// ∇log β = g/(β²c²), rotate about v × ∇log β by a Cayley step.
// The connection bends the trajectory without adding kinetic energy.
export function transportBud(v, j, g, travel, beta2) {
  const x = v[j], y = v[j + 1], z = v[j + 2];
  const k = travel / (2 * beta2 * lightSpeed ** 2);
  const a = k * (y * g[2] - z * g[1]), b = k * (z * g[0] - x * g[2]), c = k * (x * g[1] - y * g[0]);
  const r2 = a * a + b * b + c * c;
  // The frozen rotation axis is perpendicular to v.
  const scale = 2 / (1 + r2);
  v[j] += scale * (b * z - c * y - r2 * x);
  v[j + 1] += scale * (c * x - a * z - r2 * y);
  v[j + 2] += scale * (a * y - b * x - r2 * z);
}

// Reduce the rigid rotation of the undeformed tree to a scalar time
// constant. Averaging the squared lever arm over axes gives 2 |x|² / 3.
// The common factor cancels in the ratio of inertia to viscous torque.
export function rotationalDecay(trace, signals, viscosity) {
  const { nodes, roots } = trace;
  const inertia = new Float64Array(nodes.length - roots + 1);
  const drag = new Float64Array(inertia.length);
  const coefficient = dragCoefficient(viscosity);
  for (let i = roots; i < nodes.length; i++) {
    const edge = i - roots;
    inertia[edge + 1] = inertia[edge];
    drag[edge + 1] = drag[edge];
    if (!signals[i].leaf) continue;
    const [x, y, z] = nodes[i].position;
    const r2 = x * x + y * y + z * z;
    const volume = budVolume(trace, signals[i].weight);
    inertia[edge + 1] += referenceMass * volume * r2;
    drag[edge + 1] += coefficient * Math.cbrt(volume) * r2;
  }
  // Prefix sums allow a changing growth cut without a second bud pass.
  // Diameter grows as the cube root of the revealed volume fraction.
  return function releaseTime({ complete = inertia.length - 1, edges = complete, growth = 0 } = {}) {
    if (trace.quantizedMass && edges > complete && growth > 0) {
      // Only the emerging generation needs individual occupation counts.
      let I = inertia[complete], B = drag[complete];
      for (let i = roots + complete; i < roots + edges; i++) {
        if (!signals[i].leaf) continue;
        const [x, y, z] = nodes[i].position, r2 = x * x + y * y + z * z;
        const volume = budVolume(trace, signals[i].weight, growth);
        I += referenceMass * volume * r2;
        B += coefficient * Math.cbrt(volume) * r2;
      }
      return B > 0 ? I / B : referenceMass / coefficient;
    }
    const I = inertia[complete] + growth * (inertia[edges] - inertia[complete]);
    const B = drag[complete] + Math.cbrt(growth) * (drag[edges] - drag[complete]);
    return B > 0 ? I / B : referenceMass / coefficient;
  };
}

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

// Reduce the rigid rotation of the undeformed tree to a scalar time
// constant. Averaging the squared lever arm over axes gives 2 |x|² / 3.
// The common factor cancels in the ratio of inertia to viscous torque.
export function rotationalDecay({ nodes, roots, weightUnit }, signals, viscosity) {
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
    const volume = signals[i].weight / weightUnit;
    inertia[edge + 1] += referenceMass * volume * r2;
    drag[edge + 1] += coefficient * Math.cbrt(volume) * r2;
  }
  // Prefix sums allow a changing growth cut without a second bud pass.
  // Diameter grows as the cube root of the revealed volume fraction.
  return function releaseTime({ complete = inertia.length - 1, edges = complete, growth = 0 } = {}) {
    const I = inertia[complete] + growth * (inertia[edges] - inertia[complete]);
    const B = drag[complete] + Math.cbrt(growth) * (drag[edges] - drag[complete]);
    return B > 0 ? I / B : referenceMass / coefficient;
  };
}

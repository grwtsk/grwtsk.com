import { zeroSphereRadius } from './circle.js';

// The offline piano experiment uses these two radii as gain boundaries.
// The live view always renders directly at full resolution.
export function focusBounds(frame, camera, scale) {
  return {
    inner: frame.focusCircle?.radius ?? zeroSphereRadius(frame, camera, scale, 1),
    outer: frame.sphereRadius ?? zeroSphereRadius(frame, camera, scale, frame.orbitFraction),
  };
}

const smooth = t => t * t * (3 - 2 * t);
// Positions and radii round independently to float32. At c the two
// boundaries coincide. Give the zero surface precedence within the
// rounding error of the length calculation.
const rimScale = 1 - 4 * 2 ** -23;
// Signed recall redistributes the gain parameter b between its two
// limiting curves b²/.87 and 2b-b²/.87. Both are monotone and keep the
// center at zero and the exterior at maximum attenuation.
export function focusAmount(distance, { inner, outer }, memory = 0) {
  if (distance >= outer * rimScale) return 0.87;
  const b = distance <= inner ? 0.13 * smooth((distance / inner) ** 4)
    : 0.13 + 0.74 * smooth((distance - inner) / (outer - inner));
  return b - Math.max(-1, Math.min(1, memory)) * b * (1 - b / 0.87);
}

// Quotient C_N -> C_d. Each residue has exactly N/d representatives.
export function circleOrder(ordinates) {
  if (!Number.isSafeInteger(ordinates) || ordinates < 1)
    throw new RangeError('Expected a positive number of ordinates');
  let d = Math.min(192, ordinates);
  while (ordinates % d) d--;
  return d;
}

// The generator rotates clockwise from the top by one d-th of a turn.
// Compute each point directly so repeated rotations cannot accumulate drift.
export function circlePoint(index, count, radius) {
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(count) || count < 1 ||
      !Number.isFinite(radius) || radius <= 0) throw new RangeError('Invalid circle');
  const i = index % count || 0; // Canonicalize -0 after a negative whole turn.
  const angle = 2 * Math.PI * (i < 0 ? i + count : i) / count;
  return [radius * Math.sin(angle), radius * Math.cos(angle), 0];
}

export const referenceRadius = Math.sqrt(0.618 / Math.PI);

// Project the circle back to the camera-facing plane through the origin.
// Width and height are CSS pixels of the canvas alone. Do not clamp to fit.
export function circleAnchors(count) {
  const axes = Array.from({ length: count }, (_, i) => circlePoint(i, count, 1));
  const out = new Float64Array(3 * count);
  return ({ width, height }, camera, scale) => {
    const m = camera.matrixWorld.elements;
    const radius = referenceRadius * Math.sqrt(width * height) / scale;
    for (let i = 0; i < count; i++) {
      const [x, y] = axes[i];
      for (let k = 0; k < 3; k++)
        out[3 * i + k] = radius * (x * m[k] + y * m[4 + k]);
    }
    return out;
  };
}

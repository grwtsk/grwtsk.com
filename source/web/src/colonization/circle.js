// The generator rotates clockwise from the top by one d-th of a turn.
// Compute each point directly so repeated rotations cannot accumulate drift.
export function circlePoint(index, count, radius) {
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(count) || count < 1 ||
      !Number.isFinite(radius) || radius <= 0) throw new RangeError('Invalid circle');
  const i = index % count || 0; // Canonicalize -0 after a negative whole turn.
  const angle = 2 * Math.PI * (i < 0 ? i + count : i) / count;
  return [radius * Math.sin(angle), radius * Math.cos(angle), 0];
}

export const referenceRadius = Math.sqrt(0.6118 / Math.PI);

// Size the full disk by viewport area. Clip at the canvas without stretching.
export const shadowRadius = (width, height) => referenceRadius * Math.sqrt(width * height);

// Project the circle back to the camera-facing plane through the origin.
export function circleAnchors(roots) {
  // Keep the reference directions through every camera move and resize.
  // A bare count is the regular polygon used by synthetic circle fixtures.
  const axes = typeof roots === 'number'
    ? Array.from({ length: roots }, (_, i) => circlePoint(i, roots, 1))
    : roots.map(([x, y]) => {
      const norm = Math.hypot(x, y);
      if (!(norm > 0)) throw new RangeError('Invalid root direction');
      return [x / norm, y / norm];
    });
  const count = axes.length;
  const out = new Float64Array(3 * count);
  return ({ width, height }, camera, scale, phase = 0) => {
    const m = camera.matrixWorld.elements;
    const cos = Math.cos(phase), sin = Math.sin(phase);
    const radius = shadowRadius(width, height) / scale;
    for (let i = 0; i < count; i++) {
      const [u, v] = axes[i];
      const x = u * cos - v * sin, y = u * sin + v * cos;
      for (let k = 0; k < 3; k++)
        out[3 * i + k] = radius * (x * m[k] + y * m[4 + k]);
    }
    return out;
  };
}

// The generator rotates clockwise from the top by one d-th of a turn.
// Compute each point directly so repeated rotations cannot accumulate drift.
export function circlePoint(index, count, radius) {
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(count) || count < 1 ||
      !Number.isFinite(radius) || radius <= 0) throw new RangeError('Invalid circle');
  const i = index % count || 0; // Canonicalize -0 after a negative whole turn.
  const angle = 2 * Math.PI * (i < 0 ? i + count : i) / count;
  return [radius * Math.sin(angle), radius * Math.cos(angle), 0];
}

// The planar seeds and physical root constraint belong to the original
// growth trace. Changing these would reassign terminal prime identities.
export const referenceRadius = Math.sqrt(0.6118 / Math.PI);

// Size the full disk by viewport area. Clip at the canvas without stretching.
export const shadowRadius = (width, height) => referenceRadius * Math.sqrt(width * height);

// The visible zero sphere has an independent projection. Its full disk
// occupies 1/φ of the CSS viewport, including the footer, before clipping.
const inversePhi = (Math.sqrt(5) - 1) / 2;
export const zeroDisplayRadius = (width, height) => Math.sqrt(inversePhi * width * height / Math.PI);

// A perspective ray through the silhouette is tangent to the sphere.
// At the origin the focal length is the camera distance times the scale.
export function worldRadius(pixels, camera, scale) {
  if (!camera?.isPerspectiveCamera) return pixels / scale;
  const d = camera.position.length();
  return d * pixels / Math.hypot(pixels, d * scale);
}

// The live root sphere always uses the full radius. The optional fraction
// parameterizes test geometries and the fixed inner contact sphere.
export function zeroSphereRadius({ width, height }, camera, scale, orbitFraction = 0) {
  const rest = worldRadius(shadowRadius(width, height), camera, scale);
  return rest / Math.hypot(1, orbitFraction);
}

// The inner radius is fixed at 1/sqrt(2) of the root radius. Project
// its tangent cone back to CSS pixels for lighting and picking. Scaling the
// apparent rest radius directly would miss perspective foreshortening.
export function focusCircle(viewport, camera, scale = 1) {
  const radius = zeroSphereRadius(viewport, camera, scale, 1);
  const ratio = camera?.isPerspectiveCamera ? radius / camera.position.length() : 0;
  return { radius, pixels: scale * radius / Math.sqrt(1 - ratio * ratio) };
}

// Keep each spectral longitude. Equal steps in z cut equal areas from
// the unit sphere. Place each mark at the midpoint of its band, sharing
// the combined band midpoint when phase concentrations tie.
export function sphereDirections(marks) {
  const order = marks.map(({ sumX, sumY, count }, i) => {
    const concentration = Math.hypot(sumX, sumY) / count;
    if (!(count > 0 && Number.isFinite(concentration))) throw new RangeError('Invalid phase concentration');
    return { i, concentration };
  }).sort((a, b) => a.concentration - b.concentration);
  const axes = new Array(marks.length);
  for (let first = 0; first < order.length;) {
    let end = first + 1;
    while (end < order.length && order[end].concentration === order[first].concentration) end++;
    const z = (first + end) / order.length - 1;
    const radial = Math.sqrt(1 - z * z);
    for (; first < end; first++) {
      const { i } = order[first];
      const { x, y } = marks[i];
      const norm = Math.hypot(x, y);
      if (!(norm > 0 && Number.isFinite(norm))) throw new RangeError('Invalid root direction');
      axes[i] = [radial * x / norm, radial * y / norm, z];
    }
  }
  return axes;
}

// Rotate about the world vortex axis. The camera affects the scale of
// the sphere but never changes the orientation of the root frame.
export function sphereAnchors(marks) {
  const axes = sphereDirections(marks);
  const positions = new Float64Array(3 * axes.length);
  return (viewport, camera, scale, phase = 0, orbitFraction = 0) => {
    const radius = zeroSphereRadius(viewport, camera, scale, orbitFraction);
    const cos = Math.cos(phase), sin = Math.sin(phase);
    for (let i = 0; i < axes.length; i++) {
      const [x, y, z] = axes[i];
      positions[3 * i] = radius * (x * cos - y * sin);
      positions[3 * i + 1] = radius * (x * sin + y * cos);
      positions[3 * i + 2] = radius * z;
    }
    return { positions, radius, phase };
  };
}

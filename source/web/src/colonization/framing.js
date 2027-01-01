import { Vector3 } from 'three';
import { orbitDistance } from './camera.js';
import { width as fieldWidth } from './poisson.js';

// Read the unprojected endpoints after the growth cut and the dynamics.
// Diameter cubed is proportional to the revealed mass, including a
// partially grown tip. The draw range skips the massless root slots.
export function createDiskFraming() {
  const center = new Vector3(), p = new Vector3();
  let envelope = 0, radii = new Float64Array(0);
  return function follow(camera, points, frame) {
    const { position, diameter } = points.attributes;
    const { start, count } = points.drawRange, end = Math.min(position.count, start + count);
    const { width, height, focusCircle } = frame;
    center.set(0, 0, 0);
    let total = 0;
    for (let i = start; i < end; i++) {
      const mass = diameter.getX(i) ** 3;
      if (!mass) continue;
      center.addScaledVector(p.fromBufferAttribute(position, i), mass);
      total += mass;
    }
    if (total) center.divideScalar(total);

    // A sphere around the mass center keeps the fit independent of
    // viewing angle. Orbiting through a pole cannot pump the zoom.
    if (radii.length < position.count) radii = new Float64Array(position.count);
    let extent = 0, n = 0;
    for (let i = start; i < end; i++) {
      if (!diameter.getX(i)) continue;
      const r = p.fromBufferAttribute(position, i).distanceTo(center);
      radii[n++] = r;
      extent = Math.max(extent, r);
    }
    let radius = total ? Math.max(0.5, extent) : 1;
    // A few escaping buds can travel many field widths. Let the zoom
    // follow the body of the cloud beyond the observation volume, but
    // don't let an isolated outlier shrink the disk to a single pixel.
    if (extent > fieldWidth / 2) {
      const median = radii.subarray(0, n).sort()[Math.floor(n / 2)];
      radius = Math.min(extent, Math.max(fieldWidth / 2, 4 * median));
    }
    // Pull back immediately on expansion. Ease only the return trip so
    // fast infall does not bring the camera in with every passing bud.
    if (!total || frame.reduced || frame.modeChanged || radius >= envelope) envelope = radius;
    else if (!frame.paused) envelope = radius + (envelope - radius) * Math.exp(-(frame.delta ?? 0) / 0.45);

    // Fit the tangent cone inside the shorter canvas dimension, leaving
    // an 8% border on each side for the silhouettes and light bending.
    // Keep even offscreen tips in front of the eye in both renderers.
    const distance = Math.max(orbitDistance * Math.max(1, envelope), extent + 1);
    const scale = 0.42 * Math.min(width, height) * Math.sqrt(1 - (envelope / distance) ** 2) / envelope;
    camera.position.set(0, 0, distance).applyQuaternion(camera.quaternion).add(center);
    camera.aspect = width / height;
    camera.fov = 360 / Math.PI * Math.atan(height / (2 * scale * distance));
    camera.far = Math.max(16, distance + 2 * extent);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    if (focusCircle) {
      const { radius } = focusCircle;
      frame.focusCircle = { radius, pixels: radius * scale / Math.sqrt(1 - (radius / distance) ** 2) };
    }
    return scale;
  };
}

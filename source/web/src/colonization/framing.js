import { Vector3 } from 'three';
import { orbitDistance } from './camera.js';

// Read the unprojected endpoints after the growth cut and the dynamics.
// Diameter cubed is proportional to the revealed mass, including a
// partially grown tip. The draw range skips the massless root slots.
export function createDiskFraming() {
  const center = new Vector3(), p = new Vector3();
  let envelope = 0;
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

    // The farthest revealed bud sets the fit, even after escaping the
    // disk. A sphere about the mass center works at every orbit angle.
    let extentSquared = 0;
    for (let i = start; i < end; i++) {
      if (!diameter.getX(i)) continue;
      extentSquared = Math.max(extentSquared, p.fromBufferAttribute(position, i).distanceToSquared(center));
    }
    const radius = total ? Math.max(0.5, Math.sqrt(extentSquared)) : 1;
    // Pull back immediately on expansion. Ease only the return trip so
    // fast infall does not bring the camera in with every passing bud.
    if (!total || frame.reduced || frame.modeChanged || radius >= envelope) envelope = radius;
    else if (!frame.paused) envelope = radius + (envelope - radius) * Math.exp(-(frame.delta ?? 0) / 0.45);

    // Fit the tangent cone inside the shorter canvas dimension, leaving
    // an 8% border on each side for the silhouettes and light bending.
    const pullback = Math.max(1, envelope);
    // More connections overlap as the camera recedes. Fade only the
    // strokes and retain a faint trace even when a bud escapes far away.
    frame.wireOpacity = 0.15 + 0.35 / pullback;
    const distance = orbitDistance * pullback;
    const fit = 0.42 * Math.min(width, height) * Math.sqrt(1 - (envelope / distance) ** 2) / envelope;
    const scale = fit * (frame.zoom ?? 1);
    camera.position.set(0, 0, distance).applyQuaternion(camera.quaternion).add(center);
    camera.aspect = width / height;
    camera.fov = 360 / Math.PI * Math.atan(height / (2 * scale * distance));
    // Scale both clipping planes to preserve depth precision as the cloud expands.
    camera.near = 0.1 * pullback;
    camera.far = 16 * pullback;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    if (focusCircle) {
      const { radius } = focusCircle;
      frame.focusCircle = { radius, pixels: radius * scale / Math.sqrt(1 - (radius / distance) ** 2) };
    }
    return scale;
  };
}

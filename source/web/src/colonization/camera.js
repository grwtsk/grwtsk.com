import { PerspectiveCamera } from 'three';

const distance = 5.8;
const magnification = 3.6;
const clamp = (x, min, max) => Math.min(max, Math.max(min, x));
const growthSeconds = 12;
const rewindSeconds = 1.5;
const ease = t => t * t * (3 - 2 * t);

// Magnify the same unit-sphere framing on each viewport. Its tangent
// circle projects slightly larger than the equator at the center.
export function frameCamera(camera, width, height, yaw, elevation) {
  const diameter = Math.min(0.77 * height, 0.72 * width) * magnification;
  const scale = 0.5 * diameter * Math.sqrt(1 - 1 / distance ** 2);
  camera.aspect = width / height;
  camera.fov = 360 / Math.PI * Math.atan(height / (2 * scale * distance));
  const horizontal = distance * Math.cos(elevation);
  camera.position.set(horizontal * Math.sin(yaw), distance * Math.sin(elevation), horizontal * Math.cos(yaw));
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return scale;
}

// Closed-form critically damped spring. Splitting an interval across frames
// gives the same position and velocity for a stationary target.
function axis(initial, frequency, min = -Infinity, max = Infinity) {
  let value = initial, target = initial, velocity = 0;
  const shift = amount => { target = clamp(target + amount, min, max); };
  function advance(dt, reduced) {
    const offset = value - target;
    const slope = velocity + frequency * offset;
    const decay = Math.exp(-frequency * dt);
    if (dt > 0) {
      value = clamp(target + (offset + slope * dt) * decay, min, max);
      velocity = (velocity - frequency * slope * dt) * decay;
      if (value === min || value === max) velocity = 0;
    }
    if (reduced || (Math.abs(value - target) < 1e-6 && Math.abs(velocity) < 1e-5)) {
      value = target;
      velocity = 0;
    }
    return value;
  }
  return {
    advance, shift,
    hold() { target = value; velocity = 0; },
    coast() { shift(clamp(velocity * 0.075, -0.28, 0.28)); },
    get moving() { return value !== target || velocity !== 0; },
  };
}

export function orbit(canvas, signal, invalidate, duration) {
  const camera = new PerspectiveCamera(24, 1, 0.1, 16);
  const options = { signal };
  const yaw = axis(0.22, 30);
  const elevation = axis(0.075, 30, -1.43, 1.43);
  const spin = 0.045;
  let angle = 0, speed = spin, drag = null, paused = false;
  let previousYaw = 0.22, previousElevation = 0.075;
  let start = duration * 0.74, time = start, elapsed = 0, rewindFrom = 0;

  canvas.addEventListener('pointerdown', e => {
    if (drag || !e.isPrimary || e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, id: e.pointerId };
    yaw.hold();
    elevation.hold();
    speed = 0;
  }, options);
  canvas.addEventListener('pointermove', e => {
    if (drag?.id !== e.pointerId) return;
    const sensitivity = Math.PI / Math.max(1, Math.min(canvas.clientWidth, canvas.clientHeight));
    yaw.shift(sensitivity * (drag.x - e.clientX));
    elevation.shift(sensitivity * (e.clientY - drag.y));
    drag.x = e.clientX;
    drag.y = e.clientY;
    invalidate();
  }, options);
  function release(e) {
    if (drag?.id !== e.pointerId) return;
    drag = null;
    if (e.type === 'pointerup') {
      yaw.coast();
      elevation.coast();
    }
    invalidate();
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
    canvas.addEventListener(type, release, options);

  function replay() {
    rewindFrom = time;
    start = 0;
    elapsed = -rewindSeconds;
    paused = false;
    invalidate();
  }
  canvas.addEventListener('dblclick', replay, options);
  canvas.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    switch (event.key) {
      case 'ArrowLeft': yaw.shift(-0.1); break;
      case 'ArrowRight': yaw.shift(0.1); break;
      case 'ArrowUp': elevation.shift(0.1); break;
      case 'ArrowDown': elevation.shift(-0.1); break;
      case ' ':
        if (event.repeat) return event.preventDefault();
        paused = !paused;
        if (paused) {
          yaw.hold();
          elevation.hold();
          speed = 0;
        }
        break;
      case 'r': case 'R':
        event.preventDefault();
        if (!event.repeat) replay();
        return;
      default: return;
    }
    event.preventDefault();
    invalidate();
  }, options);

  return ({ width, height, delta, reduced }) => {
    const running = !paused && !drag && !reduced;
    if (reduced) {
      elapsed = growthSeconds;
      time = duration;
      speed = 0;
    } else if (running) {
      // Carry fractional time across the rewind boundary without looping.
      elapsed = Math.min(growthSeconds, elapsed + delta);
      time = elapsed < 0 ? rewindFrom * ease(-elapsed / rewindSeconds)
        : start + (duration - start) * ease(elapsed / growthSeconds);

      // Integrate the gradual return of the idle spin after interaction.
      const change = (spin - speed) * -Math.expm1(-delta / 0.6);
      angle += spin * delta - 0.6 * change;
      speed += change;
    }
    // Measure the angle actually traversed, including the damped drag,
    // keyboard orbit and coast. Tilt rotates about the camera's right axis.
    const azimuth = angle + yaw.advance(delta, reduced);
    const tilt = elevation.advance(delta, reduced);
    const scale = frameCamera(camera, width, height, azimuth, tilt);
    const middle = (azimuth + previousYaw) / 2;
    const turn = delta ? (azimuth - previousYaw) / delta : 0;
    const pitch = delta ? (tilt - previousElevation) / delta : 0;
    const angularVelocity = [-Math.cos(middle) * pitch, turn, Math.sin(middle) * pitch];
    previousYaw = azimuth;
    previousElevation = tilt;
    const moving = running || yaw.moving || elevation.moving;
    return { camera, scale, time, moving, angularVelocity, paused };
  };
}

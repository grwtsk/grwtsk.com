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
  // Carry the screen basis through both poles. Reconstructing it with
  // lookAt and a fixed world-up axis would flip the image by half a turn.
  camera.rotation.set(-elevation, yaw, 0, 'YXZ');
  camera.position.set(0, 0, distance).applyQuaternion(camera.quaternion);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return scale;
}

// Closed-form critically damped spring. Splitting an interval across frames
// gives the same position and velocity for a stationary target.
function axis(initial, frequency) {
  let value = initial, target = initial, velocity = 0, keySpeed = 0;
  const shift = amount => { target += amount; };
  function advance(dt, reduced, direction) {
    const offset = value - target;
    const slope = velocity + frequency * offset;
    const decay = Math.exp(-frequency * dt);
    if (dt > 0) {
      value = target + (offset + slope * dt) * decay;
      velocity = (velocity - frequency * slope * dt) * decay;
    }
    if (reduced || (Math.abs(value - target) < 1e-6 && Math.abs(velocity) < 1e-5)) {
      value = target;
      velocity = 0;
    }
    // Integrate dv/dt = (goal - v)/tau exactly, including the distance
    // traveled within the frame. Keyboard motion translates both ends
    // of the pointer spring so it cannot introduce a second delay.
    const goal = direction * 1.8;
    const tau = direction ? 0.32 : 0.18;
    let turn = goal * dt;
    if (reduced) keySpeed = 0;
    else {
      const change = (goal - keySpeed) * -Math.expm1(-dt / tau);
      turn -= tau * change;
      keySpeed += change;
      if (!direction && Math.abs(keySpeed) < 1e-5) {
        turn += tau * keySpeed;
        keySpeed = 0;
      }
    }
    value += turn;
    target += turn;
    return value;
  }
  return {
    advance, shift,
    hold() { target = value; velocity = keySpeed = 0; },
    coast() { shift(clamp(velocity * 0.075, -0.28, 0.28)); },
    get moving() { return value !== target || velocity !== 0 || keySpeed !== 0; },
  };
}

export function orbit(canvas, signal, invalidate, duration) {
  const camera = new PerspectiveCamera(24, 1, 0.1, 16);
  const options = { signal };
  const yaw = axis(0.22, 30);
  const elevation = axis(0.075, 30);
  const arrows = new Map([
    ['ArrowLeft', [yaw, -1]], ['ArrowRight', [yaw, 1]],
    ['ArrowDown', [elevation, -1]], ['ArrowUp', [elevation, 1]],
  ]);
  const held = new Set(), taps = new Set();
  function stopInput() {
    held.clear();
    taps.clear();
    yaw.hold();
    elevation.hold();
  }
  // A focus change can send keyup to a different element or window.
  canvas.addEventListener('blur', stopInput, options);
  canvas.ownerDocument?.defaultView?.addEventListener('blur', stopInput, options);
  canvas.ownerDocument?.addEventListener('visibilitychange', () => {
    if (canvas.ownerDocument.hidden) stopInput();
  }, options);
  const spin = 0.045;
  let angle = 0, speed = spin, drag = null, paused = false;
  let previousYaw = 0.22, previousElevation = 0.075;
  let start = duration * 0.74, time = start, elapsed = 0, rewindFrom = 0;

  canvas.addEventListener('pointerdown', e => {
    if (drag || !e.isPrimary || e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, id: e.pointerId };
    stopInput();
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
    if (arrows.has(event.key)) {
      event.preventDefault();
      if (!event.repeat && !held.has(event.key)) {
        held.add(event.key);
        taps.add(event.key);
        invalidate();
      }
      return;
    }
    switch (event.key) {
      case ' ':
        if (event.repeat) return event.preventDefault();
        paused = !paused;
        if (paused) {
          stopInput();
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

  canvas.addEventListener('keyup', event => {
    if (!held.delete(event.key)) return;
    event.preventDefault();
    // A tap can begin and end between frames, especially while paused.
    if (taps.delete(event.key)) {
      const [control, sign] = arrows.get(event.key);
      control.shift(sign * 0.05);
    }
    invalidate();
  }, options);

  return ({ width, height, delta, reduced }) => {
    if (delta > 0) taps.clear();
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
    const horizontal = Number(held.has('ArrowRight')) - Number(held.has('ArrowLeft'));
    const vertical = Number(held.has('ArrowUp')) - Number(held.has('ArrowDown'));
    const azimuth = angle + yaw.advance(delta, reduced, horizontal);
    const tilt = elevation.advance(delta, reduced, vertical);
    const scale = frameCamera(camera, width, height, azimuth, tilt);
    const middle = (azimuth + previousYaw) / 2;
    const turn = delta ? (azimuth - previousYaw) / delta : 0;
    const pitch = delta ? (tilt - previousElevation) / delta : 0;
    const angularVelocity = [-Math.cos(middle) * pitch, turn, Math.sin(middle) * pitch];
    previousYaw = azimuth;
    previousElevation = tilt;
    const moving = running || held.size > 0 || yaw.moving || elevation.moving;
    return { camera, scale, time, moving, angularVelocity, paused };
  };
}

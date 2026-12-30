import { PerspectiveCamera, Vector2 } from 'three';
import { createDrive } from './drive.js';
import { lightSpeed, referenceTime } from './dynamics.js';

const distance = 5.8;
// Bound the whole rotation vector. At the camera radius the fastest
// possible arc then travels one scene unit per light-crossing time.
const maxRate = lightSpeed / distance;
const magnification = 3.6;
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

// Integrate dv/dt = (goal - v)/tau, with goal = displacement / dt.
// The displacement form also handles pointer samples with equal timestamps.
const accelerationTime = 0.32;
const restSpeed = 1e-5;

function steering(decay) {
  const angle = new Vector2(), velocity = new Vector2();
  const travel = new Vector2(), change = new Vector2(), preview = new Vector2();
  function advance(dt, dx, dy, reduced) {
    travel.set(dx, dy);
    if (reduced) {
      velocity.set(0, 0);
      angle.add(travel);
    } else if (dt > 0) {
      const driven = dx || dy;
      const tau = driven ? accelerationTime : decay();
      travel.clampLength(0, dt * maxRate);
      change.copy(travel).divideScalar(dt).sub(velocity).multiplyScalar(-Math.expm1(-dt / tau));
      angle.add(travel).addScaledVector(change, -tau);
      velocity.add(change);
      if (!driven && velocity.length() < restSpeed) {
        angle.addScaledVector(velocity, tau);
        velocity.set(0, 0);
      }
    } else {
      // Equal timestamps and between-frame taps carry impulse only.
      velocity.addScaledVector(travel, 1 / accelerationTime).clampLength(0, maxRate);
    }
    return angle;
  }

  // Preview a coast between reports without double counting that time
  // when the next timestamped segment arrives.
  function remaining(dt = 0) {
    const fraction = Math.exp(-dt / decay());
    return velocity.length() * fraction < restSpeed ? 0 : fraction;
  }
  function coasting(dt) {
    return preview.copy(angle).addScaledVector(velocity, decay() * (1 - remaining(dt)));
  }
  return {
    advance, coasting, angle, velocity, remaining,
    hold(position) { angle.copy(position); velocity.set(0, 0); },
  };
}

export function orbit(canvas, signal, invalidate, duration, {
  releaseTime = () => referenceTime, onPause = () => {}, focus,
} = {}) {
  const camera = new PerspectiveCamera(24, 1, 0.1, 16);
  const options = { signal };
  let start = focus ? duration : duration * 0.74, time = start, elapsed = 0, rewindFrom = 0;
  let tau = releaseTime(time);
  const decay = () => tau;
  // A deep link faces the selected rest position without moving any bud.
  const previous = new Vector2(
    focus ? Math.atan2(focus[0], focus[2]) : 0.22,
    focus ? Math.atan2(focus[1], Math.hypot(focus[0], focus[2])) : 0.075,
  );
  const keyboard = steering(decay), pointer = steering(decay);
  keyboard.hold(previous);
  const motion = new Vector2(), excess = new Vector2(), origin = new Vector2();
  let drag = null, reducedMotion = false, sampledTime = 0;
  const arrows = new Map([
    ['ArrowLeft', [-1, 0]], ['ArrowRight', [1, 0]],
    ['ArrowDown', [0, -1]], ['ArrowUp', [0, 1]],
  ]);
  const held = new Set(), taps = new Map(), shifts = new Set();
  let shifted = false;
  // A diagonal changes heading, never the rate of drive.
  const acceleration = createDrive(decay);
  const heading = new Vector2();
  const pointers = new Map();
  let fourFingerHold = false;
  let pair = null, paused = false, manualPause = false, clockRate = 1;
  // A third touch is a held Shift key. Its position never steers.
  const direction = () => shifts.size || shifted || (pair && pointers.size === 3) ? -1 : 1;
  function steer() {
    if (manualPause || reducedMotion) return acceleration.reset();
    if (paused) return acceleration.set(0);
    let x = Number(held.has('ArrowRight')) - Number(held.has('ArrowLeft'));
    let y = Number(held.has('ArrowUp')) - Number(held.has('ArrowDown'));
    if (pair && !held.size) {
      // Twice the midpoint displacement. Normalization removes the factor
      // of two, and symmetric changes in finger separation cancel.
      x = pair.a.x + pair.b.x - pair.x;
      y = pair.y - (pair.a.y + pair.b.y);
    }
    if (x || y) {
      heading.set(x, y).normalize();
      acceleration.set(direction());
    } else acceleration.set(0);
  }
  function stopInput(freeze = false) {
    if (freeze) acceleration.set(0);
    else acceleration.reset();
    held.clear();
    taps.clear();
    // Discard unpainted samples as well as the coast. The last frame
    // stays exactly where it was, even if Space interrupts a stroke.
    keyboard.hold(previous);
    pointer.hold(origin);
    drag = null;
    sampledTime = 0;
    if (pair) {
      pair.x = pair.a.x + pair.b.x;
      pair.y = pair.a.y + pair.b.y;
    }
  }
  function loseFocus() {
    shifts.clear();
    shifted = false;
    stopInput();
    if (pointers.size) {
      const captured = [...pointers.keys()];
      pointers.clear();
      fourFingerHold = false;
      pair = null;
      syncPointerPause();
      for (const id of captured)
        if (canvas.hasPointerCapture?.(id)) canvas.releasePointerCapture(id);
      invalidate();
    }
  }
  // A focus change can send keyup to a different element or window.
  canvas.addEventListener('blur', loseFocus, options);
  canvas.ownerDocument?.defaultView?.addEventListener('blur', loseFocus, options);
  canvas.ownerDocument?.addEventListener('visibilitychange', () => {
    if (canvas.ownerDocument.hidden) loseFocus();
  }, options);
  // A four-finger toggle consumes the gesture through the final lift.
  function inspecting() {
    return pointers.size > 0 && !pair && !fourFingerHold;
  }
  function syncPointerPause() {
    if (manualPause || paused === inspecting()) return;
    paused = inspecting();
    onPause(paused, true);
  }
  function setManualPause(value) {
    manualPause = value;
    paused = value || inspecting();
    onPause(paused, paused && !manualPause);
  }
  function togglePause() {
    stopInput();
    setManualPause(!manualPause);
    invalidate();
  }

  function changePointers(at) {
    const [a, b, third] = pointers.values();
    const driving = a?.touch && b?.touch && (!third || third.touch) && pointers.size <= 3;
    if (driving && pair) {
      // Keep the steering displacement when an original finger lifts and
      // the modifier joins the pair. The signed drive keeps its momentum.
      pair.x += (a.x + b.x) - (pair.a.x + pair.b.x);
      pair.y += (a.y + b.y) - (pair.a.y + pair.b.y);
      pair.a = a;
      pair.b = b;
    } else {
      pair = driving ? { a, b } : null;
      if (a) {
        // Start single-finger orbit at the last displayed pose, even
        // when the surviving finger isn't the primary pointer.
        stopInput(!manualPause);
        if (!b) drag = Object.assign(a, { at, quiet: 0, fresh: true });
      }
    }
    syncPointerPause();
    steer();
    invalidate();
  }
  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0 || (!e.isPrimary && !pointers.size)) return;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, {
      id: e.pointerId, touch: e.pointerType === 'touch', x: e.clientX, y: e.clientY,
    });
    if (fourFingerHold) return;
    shifted = e.shiftKey ?? shifted;
    if (pointers.size === 4 && [...pointers.values()].every(point => point.touch)) {
      fourFingerHold = true;
      pair = null;
      return togglePause();
    }
    changePointers(e.timeStamp);
  }, options);

  function sample(e) {
    const x = e.clientX ?? drag.x, y = e.clientY ?? drag.y;
    const dt = clockRate * Math.max(0, (e.timeStamp - drag.at) / 1000);
    shifted = e.shiftKey ?? shifted;
    const sensitivity = direction() * Math.PI / Math.max(1, Math.min(canvas.clientWidth, canvas.clientHeight));
    const dx = (drag.x - x) * sensitivity, dy = (y - drag.y) * sensitivity;
    // After a hold, preserve the braking already displayed. Otherwise
    // the next small movement could revive the speed from the last flick.
    const quiet = drag.quiet >= tau ? drag.quiet : 0;
    if (quiet) pointer.advance(quiet, 0, 0, reducedMotion);
    pointer.advance(Math.max(0, dt - quiet), dx, dy, reducedMotion);
    sampledTime += Math.max(0, dt - drag.quiet);
    drag.x = x;
    drag.y = y;
    drag.at = Math.max(e.timeStamp, drag.at);
    drag.quiet = 0;
    drag.fresh = true;
  }
  canvas.addEventListener('pointermove', e => {
    const point = pointers.get(e.pointerId);
    if (!point) return;
    if (point !== drag) {
      point.x = e.clientX;
      point.y = e.clientY;
      shifted = e.shiftKey ?? shifted;
      if (pair) invalidate();
      return;
    }
    const events = e.getCoalescedEvents?.();
    if (events?.length) for (const point of events) sample(point);
    else sample(e);
    invalidate();
  }, options);
  function release(e) {
    if (!pointers.delete(e.pointerId)) return;
    if (fourFingerHold) {
      if (!pointers.size) fourFingerHold = false;
      return;
    }
    if (drag?.id === e.pointerId) {
      if (e.type === 'pointerup') sample(e);
      else pointer.hold(pointer.coasting(drag.quiet));
      drag = null;
    }
    changePointers(e.timeStamp);
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
    canvas.addEventListener(type, release, options);

  function replay() {
    rewindFrom = time;
    start = 0;
    elapsed = -rewindSeconds;
    setManualPause(false);
    invalidate();
  }
  canvas.addEventListener('dblclick', e => {
    if (!e.sourceCapabilities?.firesTouchEvents) replay();
  }, options);
  canvas.addEventListener('keydown', event => {
    if (event.key === 'Shift') {
      shifts.add(event.code || event.key);
      steer();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (arrows.has(event.key)) {
      shifted = event.shiftKey ?? shifted;
      event.preventDefault();
      if (!event.repeat && !held.has(event.key)) {
        // The first arrow takes over at the current orbit angle. Adding a
        // flick's tail to the ramp would clip differently at each frame rate.
        if (!paused && !held.size) pointer.hold(pointer.angle);
        held.add(event.key);
        taps.set(event.key, direction());
        steer();
        invalidate();
      }
      return;
    }
    switch (event.key) {
      case ' ':
        event.preventDefault();
        if (!event.repeat) togglePause();
        return;
      case 'r': case 'R':
        event.preventDefault();
        if (!event.repeat) replay();
        return;
      default: return;
    }
  }, options);

  canvas.addEventListener('keyup', event => {
    if (event.key === 'Shift') {
      shifts.delete(event.code || event.key);
      shifted = false;
      steer();
      return;
    }
    if (!held.delete(event.key)) return;
    steer();
    event.preventDefault();
    // A tap can begin and end between frames, especially while paused.
    const sign = taps.get(event.key);
    if (taps.delete(event.key)) {
      const [x, y] = arrows.get(event.key);
      keyboard.advance(0, sign * x * 0.05, sign * y * 0.05, reducedMotion);
    }
    invalidate();
  }, options);

  return ({ width, height, delta, reduced, medium }) => {
    clockRate = medium?.rate ?? 1;
    if (reduced && !reducedMotion && drag) {
      pointer.hold(pointer.coasting(drag.quiet));
    }
    if (reducedMotion !== reduced) {
      reducedMotion = reduced;
      steer();
    }
    // Pointer samples through lift already advanced part of this frame.
    const coast = Math.max(0, delta - sampledTime);
    if (delta > 0 || reduced) sampledTime = 0;
    if (delta > 0) taps.clear();
    if (drag) {
      if (!drag.fresh) drag.quiet += delta;
      drag.fresh = false;
    }
    const running = !paused && !reduced;
    if (reduced) {
      elapsed = growthSeconds;
      time = duration;
    } else if (running) {
      // Carry fractional time across the rewind boundary without looping.
      elapsed = Math.min(growthSeconds, elapsed + delta);
      time = elapsed < 0 ? rewindFrom * ease(-elapsed / rewindSeconds)
        : start + (duration - start) * ease(elapsed / growthSeconds);
    }
    // Both input methods see the same revealed bud volumes, including
    // while manual orbit is active with the simulation paused.
    tau = releaseTime(time);
    // Measure the angle actually traversed, including the damped drag,
    // keyboard orbit and coast. Tilt rotates about the camera's right axis.
    const horizontal = Number(held.has('ArrowRight')) - Number(held.has('ArrowLeft'));
    const vertical = Number(held.has('ArrowUp')) - Number(held.has('ArrowDown'));
    // Read the pair once per paint, after both fingers have reported.
    // The keyboard and touchscreen share the same ramp and speed limit.
    if (pair) steer();
    const { speed, travel } = acceleration.advance(paused ? 0 : delta, medium?.capacity);
    const drive = paused || reduced ? direction() * maxRate * delta / Math.max(1, Math.hypot(horizontal, vertical)) : 0;
    keyboard.angle.addScaledVector(heading, maxRate * travel);
    motion.copy(keyboard.advance(delta, horizontal * drive, vertical * drive, reduced)).sub(previous);
    motion.add(drag ? pointer.coasting(drag.quiet) : pointer.advance(coast, 0, 0, reduced));
    // The first paint after a stationary hold can have zero elapsed time.
    // Leave sampled movement intact for the next nonzero step.
    if (!reduced && !delta) motion.set(0, 0);
    // Event timestamps can span more than one frame, and a held arrow
    // can overlap a flick. Discard excess travel instead of banking it.
    if (!reduced && motion.length() > maxRate * delta) {
      excess.copy(motion);
      motion.setLength(maxRate * delta);
      keyboard.angle.sub(excess.sub(motion));
    }
    const middle = previous.x + motion.x / 2;
    const rate = delta ? maxRate * travel / delta : 0;
    const turn = paused && delta ? motion.x / delta : heading.x * rate;
    const pitch = paused && delta ? motion.y / delta : heading.y * rate;
    const angularVelocity = [-Math.cos(middle) * pitch, turn, Math.sin(middle) * pitch];
    previous.add(motion);
    const scale = frameCamera(camera, width, height, previous.x, previous.y);
    // Surface scale follows the instantaneous speed, not the mean turn
    // over the last paint. Redrawing at the same time preserves the radius.
    const keys = keyboard.remaining(), glide = pointer.remaining(drag?.quiet);
    const orbitFraction = Math.abs(speed);
    const moving = running || held.size > 0 || keys > 0 || glide > 0;
    return { camera, scale, time, moving, angularVelocity, orbitFraction, paused, running };
  };
}

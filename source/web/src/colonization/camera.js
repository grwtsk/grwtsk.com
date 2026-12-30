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
  const direction = () => shifts.size || shifted ? -1 : 1;
  // A diagonal changes heading, never the rate of drive.
  const acceleration = createDrive(decay);
  const heading = new Vector2(), stroke = new Vector2();
  function steer() {
    if (manualPause || reducedMotion) return acceleration.reset();
    if (paused) return acceleration.set(0);
    const x = Number(held.has('ArrowRight')) - Number(held.has('ArrowLeft'));
    const y = Number(held.has('ArrowUp')) - Number(held.has('ArrowDown'));
    if (x || y) {
      heading.set(x, y).normalize();
      acceleration.set(direction());
    } else if (drag && stroke.lengthSq()) {
      heading.copy(stroke);
      // A modifier change between sampling and painting must not
      // retroactively invert the pending segment.
      acceleration.set(drag.sign ?? direction());
    } else acceleration.set(0);
  }
  function stopInput(freeze = false) {
    if (freeze) acceleration.set(0);
    else acceleration.reset();
    stroke.set(0, 0);
    held.clear();
    taps.clear();
    // Discard unpainted samples as well as the coast. The last frame
    // stays exactly where it was, even if Space interrupts a stroke.
    keyboard.hold(previous);
    pointer.hold(origin);
    if (drag) {
      const { id } = drag;
      drag = null;
      if (canvas.hasPointerCapture?.(id)) canvas.releasePointerCapture(id);
      invalidate();
    }
    sampledTime = 0;
  }
  function loseFocus() {
    shifts.clear();
    shifted = false;
    stopInput();
    if (touches.size) {
      touches.clear();
      syncTouch();
      invalidate();
    }
  }
  // A focus change can send keyup to a different element or window.
  canvas.addEventListener('blur', loseFocus, options);
  canvas.ownerDocument?.defaultView?.addEventListener('blur', loseFocus, options);
  canvas.ownerDocument?.addEventListener('visibilitychange', () => {
    if (canvas.ownerDocument.hidden) loseFocus();
  }, options);
  // Space is latched. Touch only borrows the pause for the duration
  // of the gesture, including fingers still down after the primary lifts.
  const touches = new Set();
  let paused = false, manualPause = false, clockRate = 1;
  function syncTouch() {
    const touching = touches.size > 0;
    if (manualPause || paused === touching) return;
    paused = touching;
    onPause(paused, true);
  }
  function setManualPause(value) {
    manualPause = value;
    paused = value || touches.size > 0;
    onPause(paused, paused && !manualPause);
  }

  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    const touch = e.pointerType === 'touch';
    if (touches.size) {
      if (touch) {
        touches.add(e.pointerId);
        canvas.setPointerCapture(e.pointerId);
      }
      return;
    }
    if (drag || !e.isPrimary) return;
    if (touch) {
      touches.add(e.pointerId);
      syncTouch();
    }
    stopInput(touch && !manualPause);
    shifted = e.shiftKey ?? shifted;
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, id: e.pointerId, at: e.timeStamp, quiet: 0, fresh: true };
    invalidate();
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
    if (!drag.driven) {
      if (quiet) pointer.advance(quiet, 0, 0, reducedMotion);
      pointer.advance(Math.max(0, dt - quiet), dx, dy, reducedMotion);
    }
    if (!paused && !reducedMotion && (dx || dy)) {
      stroke.set(drag.x - x, y - drag.y).normalize();
      drag.sign = direction();
      steer();
    }
    sampledTime += Math.max(0, dt - drag.quiet);
    drag.x = x;
    drag.y = y;
    drag.at = Math.max(e.timeStamp, drag.at);
    drag.quiet = 0;
    drag.fresh = true;
  }
  canvas.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId) return;
    const events = e.getCoalescedEvents?.();
    if (events?.length) for (const point of events) sample(point);
    else sample(e);
    invalidate();
  }, options);
  function release(e) {
    const released = touches.delete(e.pointerId);
    if (drag?.id === e.pointerId) {
      if (e.type === 'pointerup') sample(e);
      else pointer.hold(pointer.coasting(drag.quiet));
      drag = null;
    } else if (!released) return;
    if (released) syncTouch();
    steer();
    invalidate();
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
        held.add(event.key);
        taps.set(event.key, direction());
        steer();
        invalidate();
      }
      return;
    }
    switch (event.key) {
      case ' ':
        if (event.repeat) return event.preventDefault();
        stopInput();
        setManualPause(!manualPause);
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
      drag.driven = false;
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
    const running = !paused && !drag && !reduced;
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
    // The drive supplies both the camera turn and the fluid impulse.
    // Keep the direct gesture for inspection or a flick completed
    // between paints. Once the drive takes it, discard that preview
    // to avoid integrating each sample twice and clipping by frame.
    const { speed, travel } = acceleration.advance(paused ? 0 : delta, medium?.capacity);
    const drivingDrag = drag && !paused && !reduced && stroke.lengthSq();
    if (drivingDrag && delta > 0) {
      if (!drag.driven) {
        pointer.hold(origin);
        drag.driven = true;
      }
      if (drag.sign !== undefined) {
        drag.sign = undefined;
        steer();
      }
    }
    const drive = paused || reduced ? direction() * maxRate * delta / Math.max(1, Math.hypot(horizontal, vertical)) : 0;
    keyboard.angle.addScaledVector(heading, maxRate * travel);
    motion.copy(keyboard.advance(delta, horizontal * drive, vertical * drive, reduced)).sub(previous);
    if (!drivingDrag) motion.add(drag ? pointer.coasting(drag.quiet) : pointer.advance(coast, 0, 0, reduced));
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
    const moving = running || held.size > 0 || keys > 0 || glide > 0 || (!paused && orbitFraction > 0) || !!drivingDrag;
    return { camera, scale, time, moving, angularVelocity, orbitFraction, paused, running };
  };
}

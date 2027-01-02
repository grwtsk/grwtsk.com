import { PerspectiveCamera, Vector2 } from 'three';
import { lightSpeed, referenceTime } from './dynamics.js';

export const orbitDistance = 5.8;
// Held steering turns the camera at a fixed rate in radians per wall
// second. Only a pointer flick can coast after release.
const orbitRate = 0.8;
const tapAngle = 0.05;
// Limit the speed of a pointer stroke at the camera radius.
const maxRate = lightSpeed / orbitDistance;
const magnification = 3.6;
const growthSeconds = 12;
const rewindSeconds = 1.5;
const ease = t => t * t * (3 - 2 * t);

// Reference projection for the root sphere and the manual orbit pose.
// Only a copy is reframed around the moving buds, after simulation.
export function frameCamera(camera, width, height, yaw, elevation) {
  const diameter = Math.min(0.77 * height, 0.72 * width) * magnification;
  const scale = 0.5 * diameter * Math.sqrt(1 - 1 / orbitDistance ** 2);
  camera.aspect = width / height;
  camera.fov = 360 / Math.PI * Math.atan(height / (2 * scale * orbitDistance));
  // Carry the screen basis through both poles. Reconstructing it with
  // lookAt and a fixed world-up axis would flip the image by half a turn.
  camera.rotation.set(-elevation, yaw, 0, 'YXZ');
  camera.position.set(0, 0, orbitDistance).applyQuaternion(camera.quaternion);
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
      // Equal timestamps carry impulse only.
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
    advance, coasting, remaining,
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
  const pose = new Vector2(
    focus ? Math.atan2(focus[0], focus[2]) : 0.22,
    focus ? Math.atan2(focus[1], Math.hypot(focus[0], focus[2])) : 0.075,
  );
  const pointer = steering(decay);
  const lastPointer = new Vector2(), motion = new Vector2(), pending = new Vector2();
  function stopPointer() {
    pointer.hold(lastPointer.set(0, 0));
    sampledTime = 0;
  }
  let drag = null, reducedMotion = false, sampledTime = 0;
  const arrows = new Map([
    ['ArrowLeft', [-1, 0]], ['ArrowRight', [1, 0]],
    ['ArrowDown', [0, -1]], ['ArrowUp', [0, 1]],
  ]);
  const held = new Set(), taps = new Map(), shifts = new Set();
  let shifted = false;
  const heading = new Vector2();
  const pointers = new Map();
  let logZoom = null, pinchStart = null;
  let fourFingerHold = false;
  let pair = null, paused = false, manualPause = false;
  // A third touch is a held Shift key. Its position never steers.
  const direction = () => shifts.size || shifted || (pair && pointers.size === 3) ? -1 : 1;
  function steer(dt) {
    let x = Number(held.has('ArrowRight')) - Number(held.has('ArrowLeft'));
    let y = Number(held.has('ArrowUp')) - Number(held.has('ArrowDown'));
    if (pair && !held.size && !paused && !reducedMotion) {
      // Read the midpoint once per frame. A pinch cancels, and the
      // normalized heading makes diagonal and axial turns equally fast.
      x = pair.a.x + pair.b.x - pair.x;
      y = pair.y - (pair.a.y + pair.b.y);
    }
    if (x || y) pose.addScaledVector(heading.set(x, y).normalize(), direction() * orbitRate * dt);
    pose.add(pending);
    pending.set(0, 0);
  }
  function stopInput() {
    held.clear();
    taps.clear();
    // Discard unpainted samples as well as the coast. The last frame
    // stays exactly where it was, even if Space interrupts a stroke.
    pending.set(0, 0);
    stopPointer();
    drag = null;
    if (pair) {
      pair.x = pair.a.x + pair.b.x;
      pair.y = pair.a.y + pair.b.y;
    }
  }
  function loseFocus() {
    pinchStart = null;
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
      // the modifier joins the pair.
      pair.x += (a.x + b.x) - (pair.a.x + pair.b.x);
      pair.y += (a.y + b.y) - (pair.a.y + pair.b.y);
      pair.a = a;
      pair.b = b;
    } else {
      pair = driving ? { a, b } : null;
      if (a) {
        // Start single-finger orbit at the last displayed pose, even
        // when the surviving finger isn't the primary pointer.
        stopInput();
        if (!b) drag = Object.assign(a, { at, quiet: 0, fresh: true });
      }
    }
    syncPointerPause();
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
    const dt = Math.max(0, (e.timeStamp - drag.at) / 1000);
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

  // Only null selects automatic framing. Reversing a gesture back to
  // unit magnification still holds the view. Log steps remain reversible
  // even when their exponential exceeds the renderer's numeric range.
  function setLogZoom(value) {
    if (value === logZoom) return;
    logZoom = value;
    invalidate();
  }
  const gestureOptions = { signal, passive: false };
  canvas.addEventListener('wheel', e => {
    if (e.metaKey || e.altKey || !Number.isFinite(e.deltaY) || !e.deltaY) return;
    e.preventDefault();
    if (pinchStart !== null) return;
    // Chromium and Firefox report trackpad pinches as Ctrl+wheel.
    const sensitivity = e.ctrlKey ? 0.01 : e.deltaMode ? 0.035 : 0.0015;
    setLogZoom((logZoom ?? 0) - e.deltaY * sensitivity);
  }, gestureOptions);
  // Safari reports cumulative scale from gesturestart. Direct touches
  // already steer the orbit via the pointer handlers above.
  canvas.addEventListener('gesturestart', e => {
    if (pointers.size > 1) return;
    e.preventDefault();
    pinchStart = logZoom ?? 0;
  }, gestureOptions);
  canvas.addEventListener('gesturechange', e => {
    if (pinchStart === null) return;
    e.preventDefault();
    if (Number.isFinite(e.scale) && e.scale > 0 && (e.scale !== 1 || logZoom !== null))
      setLogZoom(pinchStart + Math.log(e.scale));
  }, gestureOptions);
  canvas.addEventListener('gestureend', e => {
    if (pinchStart === null) return;
    e.preventDefault();
    pinchStart = null;
  }, gestureOptions);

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
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (arrows.has(event.key)) {
      shifted = event.shiftKey ?? shifted;
      event.preventDefault();
      if (!event.repeat && !held.has(event.key)) {
        // Take over from a flick at the last displayed pose.
        if (!drag && !held.size) stopPointer();
        held.add(event.key);
        taps.set(event.key, direction());
        invalidate();
      }
      return;
    }
    switch (event.key) {
      case '0':
        event.preventDefault();
        pinchStart = null;
        setLogZoom(null);
        return;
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
      return;
    }
    if (!held.delete(event.key)) return;
    event.preventDefault();
    // A tap can begin and end between frames, especially while paused.
    const sign = taps.get(event.key);
    if (taps.delete(event.key)) {
      const [x, y] = arrows.get(event.key);
      pending.x += sign * x * tapAngle;
      pending.y += sign * y * tapAngle;
    }
    invalidate();
  }, options);

  return ({ width, height, delta, reduced, elapsed: dt = delta }) => {
    if (reduced && !reducedMotion && drag) {
      pointer.hold(pointer.coasting(drag.quiet));
    }
    reducedMotion = reduced;
    // Pointer samples through lift already advanced part of this frame.
    const coast = Math.max(0, dt - sampledTime);
    if (dt > 0 || reduced) sampledTime = 0;
    if (dt > 0) taps.clear();
    if (drag) {
      if (!drag.fresh) drag.quiet += dt;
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
    // Keep pointer samples until a positive interval, including flicks
    // that start and finish between paints. Never feed the camera's
    // displacement, speed or heading into the physics.
    tau = releaseTime(time);
    if (dt > 0 || reduced) {
      const position = drag ? pointer.coasting(drag.quiet) : pointer.advance(coast, 0, 0, reduced);
      motion.copy(position).sub(lastPointer);
      lastPointer.copy(position);
      if (!reduced) motion.clampLength(0, maxRate * dt);
      pose.add(motion);
    }
    steer(dt);
    const scale = frameCamera(camera, width, height, pose.x, pose.y);
    const moving = running || held.size > 0 || pointer.remaining(drag?.quiet) > 0;
    const zoom = logZoom === null ? null : Math.exp(logZoom);
    return { camera, scale, zoom, time, moving, paused, running };
  };
}

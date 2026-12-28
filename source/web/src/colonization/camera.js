import { PerspectiveCamera } from 'three';
import { referenceTime } from './dynamics.js';

const distance = 5.8;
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

function axis(decay, angle = 0) {
  let speed = 0;
  function advance(dt, displacement, reduced) {
    if (reduced) {
      speed = 0;
      angle += displacement;
    } else if (dt > 0) {
      const tau = displacement ? accelerationTime : decay();
      const change = (displacement / dt - speed) * -Math.expm1(-dt / tau);
      angle += displacement - tau * change;
      speed += change;
      if (!displacement && Math.abs(speed) < restSpeed) {
        angle += tau * speed;
        speed = 0;
      }
    } else {
      speed += displacement / accelerationTime;
    }
    return angle;
  }

  // Between pointer reports, show how far the camera would coast if
  // motion ended at the last sample. Do not integrate the same interval
  // again when the next timestamped segment arrives.
  function coasting(dt) {
    const tau = decay();
    const remaining = speed * Math.exp(-dt / tau);
    return angle + tau * (speed - (Math.abs(remaining) < restSpeed ? 0 : remaining));
  }
  return {
    advance, coasting,
    moving(dt = 0) { return Math.abs(speed) * Math.exp(-dt / decay()) >= restSpeed; },
    hold(dt = 0) { angle = coasting(dt); speed = 0; },
  };
}

export function orbit(canvas, signal, invalidate, duration, {
  releaseTime = () => referenceTime, onPause = () => {}, pick, onPlay, focus,
} = {}) {
  const camera = new PerspectiveCamera(24, 1, 0.1, 16);
  const options = { signal };
  let start = focus ? duration : duration * 0.74, time = start, elapsed = 0, rewindFrom = 0;
  let tau = releaseTime(time);
  const decay = () => tau;
  // A deep link faces the selected rest position without moving any bud.
  let previousYaw = focus ? Math.atan2(focus[0], focus[2]) : 0.22;
  let previousElevation = focus ? Math.atan2(focus[1], Math.hypot(focus[0], focus[2])) : 0.075;
  const yaw = axis(decay, previousYaw), elevation = axis(decay, previousElevation);
  const pan = axis(decay), tilt = axis(decay);
  let drag = null, reducedMotion = false, sampledTime = 0, played = false, hovered;
  const arrows = new Map([
    ['ArrowLeft', [yaw, -1]], ['ArrowRight', [yaw, 1]],
    ['ArrowDown', [elevation, -1]], ['ArrowUp', [elevation, 1]],
  ]);
  const held = new Set(), taps = new Set();
  function stopInput() {
    hovered = undefined;
    held.clear();
    taps.clear();
    yaw.hold();
    elevation.hold();
    pan.hold(drag?.quiet);
    tilt.hold(drag?.quiet);
    if (drag) invalidate();
    drag = null;
    sampledTime = 0;
  }
  // A focus change can send keyup to a different element or window.
  canvas.addEventListener('blur', stopInput, options);
  canvas.ownerDocument?.defaultView?.addEventListener('blur', stopInput, options);
  canvas.ownerDocument?.addEventListener('visibilitychange', () => {
    if (canvas.ownerDocument.hidden) stopInput();
  }, options);
  const spin = 0.045;
  let angle = 0, speed = spin, paused = false;

  // Use the last displayed frame only when the mouse actually moves.
  // Camera rotation under a resting pointer must never play a note.
  function hover(e) {
    if (!pick || e.pointerType !== 'mouse' || e.buttons || e.isPrimary === false) return;
    const bounds = canvas.getBoundingClientRect();
    const points = e.getCoalescedEvents?.();
    for (const point of points?.length ? points : [e]) {
      const bud = pick(point.clientX - bounds.left, point.clientY - bounds.top, 3);
      if (bud === hovered) continue;
      hovered = bud;
      if (bud !== undefined) onPlay(bud, true);
    }
  }
  canvas.addEventListener('pointerleave', () => { hovered = undefined; }, options);

  canvas.addEventListener('pointerdown', e => {
    if (drag) {
      if (drag.id !== e.pointerId) drag.bud = undefined;
      return;
    }
    if (!e.isPrimary || e.button !== 0) return;
    stopInput();
    played = false;
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, id: e.pointerId, at: e.timeStamp, quiet: 0, fresh: true };
    if (pick) {
      const bounds = canvas.getBoundingClientRect();
      const touch = e.pointerType === 'touch';
      drag.bud = pick(e.clientX - bounds.left, e.clientY - bounds.top, touch ? 10 : 3);
      drag.slop = touch ? 8 : 4;
    }
    speed = 0;
    invalidate();
  }, options);

  function sample(e) {
    const x = e.clientX ?? drag.x, y = e.clientY ?? drag.y;
    // Latch the hit on press. Once the pointer leaves the tap tolerance
    // it remains a drag, even if it comes back over the same moving bud.
    if (drag.bud !== undefined) {
      if (Math.hypot(x - drag.x, y - drag.y) <= drag.slop) return;
      drag.bud = undefined;
    }
    const dt = Math.max(0, (e.timeStamp - drag.at) / 1000);
    const sensitivity = Math.PI / Math.max(1, Math.min(canvas.clientWidth, canvas.clientHeight));
    const dx = (drag.x - x) * sensitivity, dy = (y - drag.y) * sensitivity;
    // After a hold, preserve the braking already displayed. Otherwise
    // the next small movement could revive the speed from the last flick.
    const quiet = drag.quiet >= tau ? drag.quiet : 0;
    if (quiet) {
      pan.advance(quiet, 0, reducedMotion);
      tilt.advance(quiet, 0, reducedMotion);
    }
    const elapsed = Math.max(0, dt - quiet);
    pan.advance(elapsed, dx, reducedMotion);
    tilt.advance(elapsed, dy, reducedMotion);
    sampledTime += Math.max(0, dt - drag.quiet);
    drag.x = x;
    drag.y = y;
    drag.at = Math.max(e.timeStamp, drag.at);
    drag.quiet = 0;
    drag.fresh = true;
  }
  canvas.addEventListener('pointermove', e => {
    if (!drag) return hover(e);
    if (drag.id !== e.pointerId) return;
    const events = e.getCoalescedEvents?.();
    if (events?.length) for (const point of events) sample(point);
    else sample(e);
    invalidate();
  }, options);
  function release(e) {
    if (e.type === 'pointercancel') hovered = undefined;
    if (!drag || drag.id !== e.pointerId) return;
    if (e.type === 'pointerup') sample(e);
    else {
      pan.hold(drag.quiet);
      tilt.hold(drag.quiet);
    }
    const bud = e.type === 'pointerup' ? drag.bud : undefined;
    drag = null;
    played = bud !== undefined;
    if (played) {
      if (e.pointerType === 'mouse') hovered = bud;
      onPlay(bud, false);
    }
    invalidate();
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
    canvas.addEventListener(type, release, options);

  function replay() {
    hovered = undefined;
    rewindFrom = time;
    start = 0;
    elapsed = -rewindSeconds;
    paused = false;
    onPause(paused);
    invalidate();
  }
  canvas.addEventListener('dblclick', () => { if (!played) replay(); }, options);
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
        onPause(paused);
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
      control.advance(0, sign * 0.05, reducedMotion);
    }
    invalidate();
  }, options);

  return ({ width, height, delta, reduced }) => {
    if (reduced && !reducedMotion && drag) {
      pan.hold(drag.quiet);
      tilt.hold(drag.quiet);
    }
    reducedMotion = reduced;
    // Pointer samples through lift already advanced part of this frame.
    const coast = Math.max(0, delta - sampledTime);
    sampledTime = 0;
    if (delta > 0) taps.clear();
    if (drag) {
      if (!drag.fresh) drag.quiet += delta;
      drag.fresh = false;
    }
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
    // All four input axes see the same revealed bud volumes, including
    // while manual orbit is active with the simulation paused.
    tau = releaseTime(time);
    // Measure the angle actually traversed, including the damped drag,
    // keyboard orbit and coast. Tilt rotates about the camera's right axis.
    const horizontal = Number(held.has('ArrowRight')) - Number(held.has('ArrowLeft'));
    const vertical = Number(held.has('ArrowUp')) - Number(held.has('ArrowDown'));
    const azimuth = angle + yaw.advance(delta, horizontal * 1.8 * delta, reduced)
      + (drag ? pan.coasting(drag.quiet) : pan.advance(coast, 0, reduced));
    const altitude = elevation.advance(delta, vertical * 1.8 * delta, reduced)
      + (drag ? tilt.coasting(drag.quiet) : tilt.advance(coast, 0, reduced));
    const scale = frameCamera(camera, width, height, azimuth, altitude);
    const middle = (azimuth + previousYaw) / 2;
    const turn = delta ? (azimuth - previousYaw) / delta : 0;
    const pitch = delta ? (altitude - previousElevation) / delta : 0;
    const angularVelocity = [-Math.cos(middle) * pitch, turn, Math.sin(middle) * pitch];
    previousYaw = azimuth;
    previousElevation = altitude;
    const moving = running || held.size > 0 || yaw.moving() || elevation.moving()
      || pan.moving(drag?.quiet) || tilt.moving(drag?.quiet);
    return { camera, scale, time, moving, angularVelocity, paused };
  };
}

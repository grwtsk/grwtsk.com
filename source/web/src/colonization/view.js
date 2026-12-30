import { canvasStage } from '../components/canvas-stage.js';
import { bankField } from './field.js';
import { growthTrace, visibleAt } from './trace.js';
import { spatialTrace } from './spatial.js';
import { focusCircle, zeroSphereRadius } from './circle.js';
import { gravityStrength } from './dynamics.js';
import { focusBounds } from './focus.js';
import { rotationFlow } from './flow.js';
import { createGalaxy } from './galaxy.js';
import { budPiano } from './piano.js';
import { circleContacts } from './circular-contact.js';
import { orbit } from './camera.js';
import { createRenderer } from './render.js';

// The canvas is the only interactive element in the presentation.
// Wait for the shadow root to mount and for any native focus change
// to finish. Leave browser shortcuts and inactive windows alone.
function keepCanvasFocus(canvas, signal) {
  const doc = canvas.ownerDocument;
  function restore() {
    if (signal.aborted || !canvas.isConnected || doc.hidden || !doc.hasFocus()) return;
    if (canvas.getRootNode().activeElement !== canvas) canvas.focus({ preventScroll: true });
  }
  const schedule = () => queueMicrotask(restore);
  canvas.tabIndex = 0;
  canvas.addEventListener('blur', schedule, { signal });
  doc.defaultView.addEventListener('focus', schedule, { signal });
  doc.addEventListener('visibilitychange', schedule, { signal });
  schedule();
}

export function presentColony(host, state, { stylesheet, focusPrime, zeroSpectrum, field = bankField, ...settings } = {}) {
  host.present(signal => {
    const input = field(state, settings);
    const history = growthTrace(input);
    const trace = field === bankField && state.ordinates ? spatialTrace(history) : history;
    return canvasStage({
      label: 'Space colonization in three dimensions',
      signal,
      setup(canvas, invalidate) {
        keepCanvasFocus(canvas, signal);
        canvas.setAttribute('aria-description', 'The local vortex carries the zero phases along an invisible sphere. Bud masses bend light and change the local pace of motion. Each bud’s own zero phases and spacings shape local curvature, changing the vortex, brightness and timing of its sound. Nearer buds appear larger. Focus follows distance from the center in three dimensions. Blur rises from zero to 13 percent at the inner sphere and 87 percent at the sphere of zeros, including in front and behind. Buds touching the invisible central circle emit color that diffuses onto surrounding buds and branches. The phases of shared zeros determine where each color brightens or dims in three dimensions. Touching buds sound and send light along their connections. The zeros set each tone’s phase. Pitches span 27.5 to 220 Hz. Spatial audio fades logarithmically to silence at full blur. Notes grow louder toward the center and softer toward the edge. Hold an arrow or drag and hold to accelerate. From rest, light speed takes the length of the local day when the hold began. The sphere of zeros contracts onto the inner focus sphere at that speed. The phases and spacings of shared zeros, the bud masses and the local vortex shape the arms of the rotating disk. Hold Shift to reverse acceleration. Space stops all motion and sound. Press Space again to resume from rest. Double-click or press R to replay growth.');
        const { spin, axialSpeed } = input;
        const marks = input.circular && state.vortex.roots;
        const galaxy = marks && createGalaxy(trace, state.responses);
        const startFlow = () => rotationFlow(trace, { spin, axialSpeed, gravityStrength, marks, responses: state.responses });
        let flow = startFlow(), reduced = false;
        const win = canvas.ownerDocument.defaultView;
        const contacts = circleContacts();
        const piano = budPiano(canvas.ownerDocument, signal, invalidate, { zeroSpectrum });
        let paused = false;
        function unlock(event) {
          if (!paused && (event.type !== 'keydown' || event.key.startsWith('Arrow'))) piano.unlock();
        }
        for (const type of ['pointerdown', 'pointerup', 'keydown'])
          canvas.addEventListener(type, unlock, { signal });
        const renderer = createRenderer(canvas, trace, focusPrime);
        const advance = orbit(canvas, signal, invalidate, trace.duration, {
          focus: trace.positions?.get(focusPrime),
          releaseTime: time => flow.releaseTime(visibleAt(trace, time)),
          onPause(value) {
            paused = value;
            if (paused) flow.stop();
            piano.stop();
          },
        });
        return {
          draw(frame) {
            const { camera, time, moving, scale, angularVelocity, orbitFraction, running } = advance(frame);
            if (frame.reduced && !reduced) flow = startFlow();
            const modeChanged = reduced !== frame.reduced;
            reduced = frame.reduced;
            const cut = visibleAt(trace, time);
            if (marks) {
              const viewport = { width: win.innerWidth || frame.width, height: win.innerHeight || frame.height };
              frame.sphereRadius = zeroSphereRadius(viewport, camera, scale, orbitFraction);
              frame.focusCircle = focusCircle(viewport, camera, scale);
              flow.setSphere(frame.sphereRadius);
              const disk = galaxy.update(orbitFraction, frame.sphereRadius, flow, cut, frame.delta);
              frame.diskThickness = disk.thickness;
              flow.setDisk(disk.map);
            }
            const spectrum = piano.sample(reduced);
            const settling = !paused && !reduced &&
              flow.advance(frame.delta, angularVelocity, cut, spectrum, undefined, running);
            const tweening = renderer.draw(frame, camera, cut, scale, flow, piano.active, dots => {
              piano.spatialize(camera, renderer.position, flow.opticalField(cut), focusBounds(frame, camera, scale));
              const changes = contacts(frame, dots, paused || modeChanged);
              if (changes.levels.size || changes.exited.length) piano.updateContacts(changes, trace.votes);
            }, paused);
            return moving || settling || !!spectrum || tweening;
          },
          dispose: renderer.dispose,
        };
      },
    });
  }, stylesheet);
}

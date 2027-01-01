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
import { createCadence } from './cadence.js';
import { mediumClock } from './drive.js';
import { gestureReader } from './gestures.js';
import { frameGraph, gpuFence } from './pipeline.js';
import { createRecall } from './recall.js';
import { circleContacts, circleRadius } from './circular-contact.js';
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
    const cadence = createCadence();
    return canvasStage({
      cadence,
      label: 'Space colonization in three dimensions',
      signal,
      setup(canvas, invalidate) {
        keepCanvasFocus(canvas, signal);
        canvas.setAttribute('aria-description', 'The local vortex carries the zero phases along an invisible sphere. Each bud gains mass in whole collision pairs. Its gravity bends light and changes how the surrounding fluid moves. The fluid pulls on the buds as their branches flex. Each bud’s own zero phases and spacings shape local curvature, changing the vortex, brightness and timing of its sound. Nearer buds appear larger. Focus follows distance from the center in three dimensions. Blur rises from zero to 13 percent at the inner sphere and 87 percent at the sphere of zeros, including in front and behind. The drawing is grayscale. Buds touching the invisible central circle sound and cast light on nearby buds and branches. The phases of shared zeros determine where the light brightens or dims along their connections. The zeros set each tone’s phase. Pitches span 27.5 to 220 Hz. Spatial audio fades logarithmically with blur. Pointer strokes and arrow presses teach local memory. Constructive recall sharpens buds and destructive recall softens them. Prediction shapes notes and motion while all circle crossings remain active. Notes grow louder toward the center and softer toward the edge. Use one finger or the primary mouse button to pause motion and sound. Drag to orbit, then release to resume. Slide two fingers in the desired direction and hold to accelerate, or hold an arrow key. Hold a third finger down to reverse acceleration. Return to one finger to pause and orbit. The simulated speed of light follows the sustainable frame rate measured in this browser. The sphere of zeros contracts onto the inner focus sphere at that speed. The phases and spacings of shared zeros, the bud masses and the local vortex shape the arms of the rotating disk. Hold Shift to reverse acceleration. Tap with four fingers or press Space to stop motion and sound. Repeat either gesture to resume from rest. Double-click or press R to replay growth.');
        const { spin, axialSpeed } = input;
        const marks = input.circular && state.vortex.roots;
        const galaxy = marks && createGalaxy(trace, state.responses);
        const startFlow = () => rotationFlow(trace, { spin, axialSpeed, gravityStrength, marks, responses: state.responses });
        let flow = startFlow(), reduced = false;
        const win = canvas.ownerDocument.defaultView;
        const contacts = circleContacts();
        const renderer = createRenderer(canvas, trace, focusPrime);
        const fence = gpuFence(renderer.gl);
        let paused = false, inspecting = false, rate = 1, projection;
        const now = () => win.performance.now() / 1000;
        // Evidence is timestamped in wall seconds. Transform rates into
        // those units too, including away-time decay in a saved snapshot.
        const recall = createRecall(trace, state.responses, {
          win, medium: () => ({
            rate, viscosity: flow.viscosity * rate, slip: flow.slip * rate,
            releaseTime: () => flow.releaseTime() / rate,
          }),
        });
        const piano = budPiano(canvas.ownerDocument, signal, invalidate, { zeroSpectrum, onStop: recall.stop });
        const gesture = gestureReader(renderer, node => {
          if (recall.observe(node, now())) invalidate();
        });
        function inputEvent(event) {
          if (paused && (!inspecting || event.type === 'keydown')) return;
          // Sound resumes when a second finger lands or the last pointer lifts.
          if (event.type === 'keydown' && event.key.startsWith('Arrow')) piano.unlock();
          if (projection) gesture(event, projection.width, projection.height, circleRadius(projection));
        }
        for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture', 'keydown'])
          canvas.addEventListener(type, inputEvent, { signal });
        const advance = orbit(canvas, signal, invalidate, trace.duration, {
          focus: trace.positions?.get(focusPrime),
          releaseTime: time => flow.releaseTime(visibleAt(trace, time)),
          onPause(value, temporary) {
            paused = value;
            inspecting = temporary && paused;
            if (temporary) {
              if (paused) piano.suspend();
              else piano.unlock();
            } else {
              if (paused) flow.stop();
              piano.stop();
            }
            invalidate(true);
          },
        });
        const draw = frameGraph({
          orbit(frame) {
            if (!paused && !frame.reduced) {
              frame.medium = mediumClock(cadence, frame.elapsed);
              frame.delta = frame.medium.delta;
            }
            rate = frame.medium?.rate ?? 1;
            frame.modeChanged = reduced !== frame.reduced;
            if (frame.modeChanged) recall.stop();
            if (frame.reduced && !reduced) flow = startFlow();
            reduced = frame.reduced;
            return advance(frame);
          },
          growth(frame, read) {
            const { time, camera, scale, orbitFraction } = read('orbit');
            const cut = visibleAt(trace, time);
            if (marks) {
              const viewport = { width: win.innerWidth || frame.width, height: win.innerHeight || frame.height };
              frame.focusCircle = focusCircle(viewport, camera, scale);
              if (inspecting && projection && !frame.modeChanged) {
                frame.sphereRadius = projection.sphereRadius;
                frame.diskThickness = projection.diskThickness;
                return cut;
              }
              frame.sphereRadius = zeroSphereRadius(viewport, camera, scale, orbitFraction);
              flow.setSphere(frame.sphereRadius);
              const disk = galaxy.update(orbitFraction, frame.sphereRadius, flow, cut, frame.delta);
              frame.diskThickness = disk.thickness;
              flow.setDisk(disk.map);
            }
            return cut;
          },
          spectrum: frame => inspecting ? undefined : piano.sample(frame.reduced),
          motion(frame, read) {
            const { angularVelocity, running } = read('orbit');
            // The last projected declaration drives the next integration.
            // The render pass will evaluate its successor exactly once.
            return !paused && !reduced && flow.advance(frame.delta, angularVelocity,
              read('growth'), read('spectrum'), recall.pressure, running);
          },
          optics(frame, read) {
            const { camera, scale } = read('orbit');
            return { field: flow.opticalField(read('growth')), bounds: focusBounds(frame, camera, scale) };
          },
          submit(frame, read) {
            const { camera, scale, moving } = read('orbit');
            const cut = read('growth'), settling = read('motion'), spectrum = read('spectrum');
            if (recall.running) frame.recall = recall;
            const tweening = renderer.draw(frame, camera, cut, scale, flow, piano.active, dots => {
              // Reconcile sound against the last playing frame on lift.
              // Crossings seen only while inspecting must remain silent.
              if (inspecting) return;
              const changes = contacts(frame, dots, paused || frame.modeChanged);
              const clock = now();
              const forecast = recall.running
                ? recall.advance(clock, dots.filter(dot => changes.levels.has(dot.node)), flow.activity)
                : undefined;
              if (changes.levels.size || changes.exited.length || piano.active.size) {
                const { field, bounds } = read('optics');
                piano.spatialize(camera, renderer.position, field, bounds, { c: frame.medium?.c, recall, forecast });
                piano.updateContacts(changes, trace.votes);
              }
              if (forecast?.due) recall.acknowledge(clock);
              return forecast;
            }, paused);
            projection = frame;
            if (paused || reduced) fence.clear();
            else fence.submit();
            return moving || settling || !!spectrum || tweening;
          },
        }, 'submit');
        return {
          draw, busy: fence.busy,
          dispose() {
            fence.clear();
            renderer.dispose();
          },
        };
      },
    });
  }, stylesheet);
}

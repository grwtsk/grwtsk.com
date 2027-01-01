import { canvasStage } from '../components/canvas-stage.js';
import { bankField } from './field.js';
import { growthTrace, visibleAt } from './trace.js';
import { spatialTrace } from './spatial.js';
import { focusCircle, zeroSphereRadius } from './circle.js';
import { gravityStrength } from './dynamics.js';
import { rotationFlow } from './flow.js';
import { createGalaxy } from './galaxy.js';
import { createCadence } from './cadence.js';
import { mediumClock } from './drive.js';
import { gestureReader } from './gestures.js';
import { frameGraph, gpuFence } from './pipeline.js';
import { createRecall } from './recall.js';
import { circleRadius } from './circular-contact.js';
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

export function presentColony(host, state, { stylesheet, focusPrime, field = bankField, ...settings } = {}) {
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
        canvas.setAttribute('aria-description', [
          'Red lines connect associated zeros. Grey lines connect zeros to their neighborhoods.',
          'Each bud gains mass in whole collision pairs. Its gravity bends light and changes the surrounding flow.',
          'The fluid pulls on the buds as their branches flex. Nearer buds appear larger.',
          'Buds touching the invisible central circle cast light on nearby buds and branches.',
          'The phases of shared zeros determine where the light brightens or dims along their connections.',
          'Pointer strokes and arrow presses teach local memory. Predictions influence motion.',
          'Use one finger or the primary mouse button to pause. Drag to orbit, then release to resume.',
          'Slide two fingers in the desired direction and hold to accelerate, or hold an arrow key.',
          'Hold a third finger or Shift to reverse acceleration. Return to one finger to pause and orbit.',
          'Tap with four fingers or press Space to stop motion. Repeat either gesture to resume from rest.',
          'Double-click or press R to replay growth.',
        ].join(' '));
        const { spin, axialSpeed } = input;
        const marks = input.circular && state.vortex.roots;
        const galaxy = marks && createGalaxy(trace, state.responses);
        const startFlow = () => rotationFlow(trace, { spin, axialSpeed, gravityStrength, marks, responses: state.responses });
        let flow = startFlow(), reduced = false;
        const win = canvas.ownerDocument.defaultView;
        const active = new Map(), illuminated = [];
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
        canvas.ownerDocument.addEventListener('visibilitychange', () => {
          if (canvas.ownerDocument.hidden) recall.stop();
        }, { signal });
        win.addEventListener('pagehide', recall.stop, { signal });
        const gesture = gestureReader(renderer, node => {
          if (recall.observe(node, now())) invalidate();
        });
        function inputEvent(event) {
          if (paused && (!inspecting || event.type === 'keydown')) return;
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
            if (!temporary) {
              if (paused) flow.stop();
              recall.stop();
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
          motion(frame, read) {
            const { angularVelocity, running } = read('orbit');
            // The last projected declaration drives the next integration.
            // The render pass will evaluate its successor exactly once.
            return !paused && !reduced && flow.advance(frame.delta, angularVelocity,
              read('growth'), undefined, recall.pressure, running);
          },
          submit(frame, read) {
            const { camera, scale, moving } = read('orbit');
            const cut = read('growth'), settling = read('motion');
            const tweening = renderer.draw(frame, camera, cut, scale, flow, active, (dots, contacts) => {
              // Use the rendered silhouettes for both illumination and prediction.
              active.clear();
              illuminated.length = 0;
              for (const dot of dots) if (contacts.has(dot.i)) {
                active.set(dot.node, 1);
                illuminated.push(dot);
              }
              if (inspecting || !recall.running) return;
              const clock = now();
              const forecast = recall.advance(clock, illuminated, flow.activity);
              if (forecast?.due) recall.acknowledge(clock);
              return forecast;
            }, paused);
            projection = frame;
            if (paused || reduced) fence.clear();
            else fence.submit();
            return moving || settling || tweening;
          },
        }, 'submit');
        return {
          draw, busy: fence.busy,
          dispose() {
            recall.stop();
            fence.clear();
            renderer.dispose();
          },
        };
      },
    });
  }, stylesheet);
}

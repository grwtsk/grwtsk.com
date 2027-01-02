import { PerspectiveCamera } from 'three';
import { canvasStage } from '../components/canvas-stage.js';
import { bankField } from './field.js';
import { growthTrace, visibleAt } from './trace.js';
import { spatialTrace } from './spatial.js';
import { focusCircle, zeroDisplayRadius, zeroSphereRadius } from './circle.js';
import { gravityStrength } from './dynamics.js';
import { rotationFlow } from './flow.js';
import { createCadence } from './cadence.js';
import { mediumClock } from './drive.js';
import { gestureReader } from './gestures.js';
import { frameGraph, gpuFence } from './pipeline.js';
import { createRecall } from './recall.js';
import { circleRadius } from './circular-contact.js';
import { orbit } from './camera.js';
import { createDiskFraming } from './framing.js';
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

export function presentColony(host, state, { stylesheet, focusPrime, FrameWorker, field = bankField, ...settings } = {}) {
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
        // While the shadow stylesheet loads, an intrinsic 300×150 canvas
        // would feed its pixel buffer size back into the first projection.
        // The stage waits for ResizeObserver to report the CSS dimensions.
        if (stylesheet) canvas.width = canvas.height = 0;
        keepCanvasFocus(canvas, signal);
        canvas.setAttribute('aria-description', [
          'Red lines connect associated zeros. Grey lines connect zeros to their neighborhoods.',
          'Each bud gains mass in whole collision pairs. Its gravity bends light and changes the surrounding flow.',
          'Buds fall freely, exchange momentum on contact and stir the fluid. Branches trace their motion.',
          'Red points mark source primes positioned by the phases of their associated zeta zeros.',
          'The red sphere stays fixed in the viewport. The blue focal sphere follows the center of mass.',
          'Buds touching the blue region cast light on nearby buds and branches.',
          'The phases of shared zeros determine where the light brightens or dims along their connections.',
          'Zero phases set the initial spin. Gravity drives accretion. Steering changes only the view.',
          'The camera follows the buds’ center of mass. By default it fits every bud, even after it escapes the disk.',
          'Scroll with two fingers or pinch on a trackpad to take over zoom. Press 0 to resume automatic zoom.',
          'Use one finger or the primary mouse button to pause. Drag to orbit, then release to resume.',
          'Hold an arrow key or slide and hold two fingers to turn the camera at a steady speed.',
          'Hold a third finger or Shift to reverse the turn. Return to one finger to pause and orbit.',
          'Tap with four fingers or press Space to pause. Repeat either gesture to resume.',
          'Double-click or press R to replay growth.',
        ].join(' '));
        const marks = input.circular && state.vortex.roots;
        // The phase current sets only the initial angular momentum.
        // Neither the camera nor the fluid maintains that rotation.
        const startFlow = () => rotationFlow(trace, {
          freeFall: true, gravityStrength, marks, responses: state.responses,
          phaseCurrent: marks ? state.vortex.zeros?.current : undefined,
        });
        let flow = startFlow(), reduced = false;
        const win = canvas.ownerDocument.defaultView;
        const active = new Map(), illuminated = [];
        const renderer = createRenderer(canvas, trace, focusPrime, FrameWorker);
        const display = new PerspectiveCamera(), follow = createDiskFraming();
        const fence = gpuFence(renderer.gl, 2);
        let paused = false, inspecting = false, rate = 1, projection, viewport;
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
          releaseTime: time => flow.cameraDecay(visibleAt(trace, time)),
          onPause(value, temporary) {
            paused = value;
            inspecting = temporary && paused;
            // Freeze the simulation clock without discarding orbital momentum.
            if (!temporary) recall.stop();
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
            const { time, camera, scale } = read('orbit');
            if (marks) {
              const width = win.innerWidth || frame.width, height = win.innerHeight || frame.height;
              // Orbit changes orientation only. Refitting on each turn would
              // feed camera roundoff back into the physical root positions.
              if (!viewport || viewport.width !== width || viewport.height !== height || viewport.scale !== scale) {
                viewport = { width, height, scale };
                viewport.circle = focusCircle(viewport, camera, scale);
                viewport.radius = zeroSphereRadius(viewport, camera, scale);
                viewport.zeroPixels = zeroDisplayRadius(width, height);
              }
              frame.focusCircle = viewport.circle;
              frame.zeroPixels = viewport.zeroPixels;
              flow.setSphere(viewport.radius);
            }
            return visibleAt(trace, time);
          },
          motion(frame, read) {
            // Gestures and predictions may change the camera and highlights,
            // never the fluid velocity, mass field or applied forces.
            return read('orbit').running && flow.advance(frame.delta, undefined, read('growth'));
          },
          submit(frame, read) {
            const { camera, scale, zoom, moving } = read('orbit');
            const cut = read('growth');
            const parallel = renderer.begin?.(frame, cut, flow, paused);
            if (parallel && renderer.submitted) {
              fence.submit();
              renderer.gl.flush();
            }
            const settling = read('motion');
            // The root geometry always sees the original reference camera.
            // Only the display copy follows the cloud after the physics step.
            frame.follow = follow;
            frame.zoom = zoom;
            frame.paused = paused;
            // The drawing buffer is capped at 2× even on denser screens.
            frame.devicePixelRatio = win.devicePixelRatio;
            const tweening = renderer.draw(frame, display.copy(camera), cut, scale, flow, active, (dots, contacts) => {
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
            }, paused, parallel);
            projection = frame;
            if (paused || reduced) fence.clear();
            else if (!parallel && renderer.submitted) fence.submit();
            return moving || settling || tweening;
          },
        }, 'submit');
        return {
          draw, busy: () => fence.busy() || renderer.busy?.(),
          get pipelined() { return renderer.pipelined; },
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

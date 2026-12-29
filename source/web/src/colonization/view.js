import { canvasStage } from '../components/canvas-stage.js';
import { bankField } from './field.js';
import { growthTrace, visibleAt } from './trace.js';
import { spatialTrace } from './spatial.js';
import { sphereAnchors } from './circle.js';
import { rotationFlow } from './flow.js';
import { budPiano } from './piano.js';
import { squareContacts, squareSide } from './square.js';
import { orbit } from './camera.js';
import { createRenderer } from './render.js';

export function presentColony(host, state, { stylesheet, focusPrime, zeroSpectrum, field = bankField, ...settings } = {}) {
  host.present(signal => {
    const input = field(state, settings);
    const history = growthTrace(input);
    const trace = field === bankField && state.ordinates ? spatialTrace(history) : history;
    return canvasStage({
      label: 'Space colonization in three dimensions',
      signal,
      setup(canvas, invalidate) {
        canvas.tabIndex = 0;
        canvas.setAttribute('aria-description', 'A sphere centered at zero anchors the branches. Buds sound while they touch the center square. Drag or hold arrow keys to orbit. Space pauses and stops sound. Double-click or press R to replay growth.');
        const { spin, axialSpeed } = input;
        let phase = 0, flow = rotationFlow(trace, { spin, axialSpeed }), reduced = false, side;
        const win = canvas.ownerDocument.defaultView;
        const contacts = squareContacts();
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
          onPause(value) { paused = value; piano.stop(); },
        });
        const anchors = input.circular && sphereAnchors(state.vortex.roots);
        return {
          draw(frame) {
            const { camera, time, moving, scale, angularVelocity, running } = advance(frame);
            if (side !== squareSide(frame)) {
              side = squareSide(frame);
              canvas.getRootNode().host.style.setProperty('--square-side', side + 'px');
            }
            if (frame.reduced && !reduced) flow = rotationFlow(trace, { spin, axialSpeed });
            const modeChanged = reduced !== frame.reduced;
            reduced = frame.reduced;
            // Advance the sphere and the fluid on the same signed zero clock.
            if (running && spin) phase = (phase + spin * frame.delta) % (2 * Math.PI);
            if (anchors) {
              frame.sphere = anchors({
                width: win.innerWidth || frame.width, height: win.innerHeight || frame.height,
              }, camera, scale, phase);
              flow.pin(frame.sphere.positions);
            }
            const cut = visibleAt(trace, time);
            const spectrum = piano.sample(reduced);
            const settling = !paused && !reduced &&
              flow.advance(frame.delta, angularVelocity, cut, spectrum, undefined, running);
            renderer.draw(frame, camera, cut, scale, flow, piano.active, dots => {
              piano.spatialize(camera, renderer.position);
              const changes = contacts(frame, dots, paused || modeChanged);
              if (changes.entered.length || changes.exited.length) piano.updateContacts(changes, trace.votes);
            });
            return moving || settling || !!spectrum;
          },
          dispose: renderer.dispose,
        };
      },
    });
  }, stylesheet);
}

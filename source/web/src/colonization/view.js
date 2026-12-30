import { canvasStage } from '../components/canvas-stage.js';
import { bankField } from './field.js';
import { growthTrace, visibleAt } from './trace.js';
import { spatialTrace } from './spatial.js';
import { sphereAnchors } from './circle.js';
import { gravityStrength } from './dynamics.js';
import { rotationFlow } from './flow.js';
import { budPiano } from './piano.js';
import { circleContacts } from './circular-contact.js';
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
        canvas.setAttribute('aria-description', 'Branches start on an invisible sphere. The mass of each bud draws other buds toward it and bends the light reaching the camera. Nearer buds appear larger. Focus follows distance from the center in three dimensions. Blur rises from zero to 13 percent at the inner sphere and 87 percent at the sphere of zeros, including in front and behind. Buds touching the invisible central circle emit color that diffuses onto surrounding buds and branches. The phases of shared zeros determine where each color brightens or dims in three dimensions. Touching buds sound and send light along their connections. The zeros set each tone’s phase. Notes grow louder toward the center and softer toward the edge. Drag or hold arrow keys to orbit. Space pauses and stops sound. Double-click or press R to replay growth.');
        const { spin, axialSpeed } = input;
        const startFlow = () => rotationFlow(trace, { spin, axialSpeed, gravityStrength });
        let phase = 0, flow = startFlow(), reduced = false;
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
          onPause(value) { paused = value; piano.stop(); },
        });
        const anchors = input.circular && sphereAnchors(state.vortex.roots);
        return {
          draw(frame) {
            const { camera, time, moving, scale, angularVelocity, running } = advance(frame);
            if (frame.reduced && !reduced) flow = startFlow();
            const modeChanged = reduced !== frame.reduced;
            reduced = frame.reduced;
            // Advance the sphere and the fluid on the same signed zero clock.
            if (running && spin) phase = (phase + spin * frame.delta) % (2 * Math.PI);
            if (anchors) {
              const { positions, radius } = anchors({
                width: win.innerWidth || frame.width, height: win.innerHeight || frame.height,
              }, camera, scale, phase);
              frame.sphereRadius = radius;
              flow.pin(positions);
            }
            const cut = visibleAt(trace, time);
            const spectrum = piano.sample(reduced);
            const settling = !paused && !reduced &&
              flow.advance(frame.delta, angularVelocity, cut, spectrum, undefined, running);
            const tweening = renderer.draw(frame, camera, cut, scale, flow, piano.active, dots => {
              piano.spatialize(camera, renderer.position);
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

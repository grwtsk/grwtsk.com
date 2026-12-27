import { canvasStage } from '../components/canvas-stage.js';
import { treeField } from './field.js';
import { growthTrace, visibleAt } from './trace.js';
import { circleAnchors } from './circle.js';
import { rotationFlow } from './flow.js';
import { orbit } from './camera.js';
import { createRenderer } from './render.js';

export function presentColony(host, state, { stylesheet, field = treeField, ...settings } = {}) {
  host.present(signal => {
    const input = field(state, settings);
    const trace = growthTrace(input);
    return canvasStage({
      label: 'Space colonization in three dimensions',
      signal,
      setup(canvas, invalidate) {
        canvas.tabIndex = 0;
        canvas.setAttribute('aria-description', 'Drag with a mouse or finger to orbit. Flick faster to coast farther. Hold arrow keys to accelerate and release to slow down. Space pauses. Double-click or press R to replay growth.');
        const advance = orbit(canvas, signal, invalidate, trace.duration);
        const renderer = createRenderer(canvas, trace);
        const anchors = input.circular && circleAnchors(trace.roots);
        let flow = rotationFlow(trace), reduced = false;
        return {
          draw(frame) {
            const { camera, time, moving, scale, angularVelocity, paused } = advance(frame);
            if (frame.reduced && !reduced) flow = rotationFlow(trace);
            reduced = frame.reduced;
            if (anchors) flow.pin(anchors(frame, camera, scale));
            const cut = visibleAt(trace, time);
            const settling = !paused && !reduced && flow.advance(frame.delta, angularVelocity, cut);
            renderer.draw(frame, camera, cut, scale, flow);
            return moving || settling;
          },
          dispose: renderer.dispose,
        };
      },
    });
  }, stylesheet);
}

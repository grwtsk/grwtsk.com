import { canvasStage } from '../components/canvas-stage.js';
import { treeField } from './field.js';
import { growthTrace, visibleAt } from './trace.js';
import { orbit } from './camera.js';
import { createRenderer } from './render.js';
import { annotate } from './annotations.js';

export function presentColony(host, state, { stylesheet, field = treeField, ...settings } = {}) {
  host.present(signal => {
    const drawing = document.createElement('div');
    drawing.className = 'drawing';
    const input = field(state, settings);
    const trace = growthTrace(input);
    const updateLabels = annotate(drawing, trace, input);
    const canvas = canvasStage({
      label: 'Space colonization in three dimensions',
      signal,
      setup(canvas, invalidate) {
        canvas.tabIndex = 0;
        canvas.setAttribute('aria-description', 'Drag or use arrow keys to orbit. Scroll or use plus and minus to zoom. Space pauses. Double-click or press R to replay growth.');
        const advance = orbit(canvas, signal, invalidate, trace.duration);
        const renderer = createRenderer(canvas, trace);
        return {
          draw(frame) {
            const { camera, time, moving } = advance(frame);
            const cut = visibleAt(trace, time);
            renderer.draw(frame, camera, cut);
            updateLabels(frame, camera, cut);
            return moving;
          },
          dispose: renderer.dispose,
        };
      },
    });
    drawing.prepend(canvas);
    return drawing;
  }, stylesheet);
}

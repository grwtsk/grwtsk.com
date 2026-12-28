import { canvasStage } from '../components/canvas-stage.js';
import { treeField } from './field.js';
import { growthTrace, visibleAt } from './trace.js';
import { circleAnchors } from './circle.js';
import { rotationFlow } from './flow.js';
import { ambientInput } from './ambient.js';
import { budPiano } from './piano.js';
import { orbit } from './camera.js';
import { createRenderer } from './render.js';

// The view borrows the existing logo as a touch target. Leave the shell
// exactly as it was when this presentation is replaced.
function microphone(canvas, signal) {
  const doc = canvas.ownerDocument, win = doc.defaultView;
  const logo = doc.querySelector('footer > .footer-logo');
  const reduced = win.matchMedia('(prefers-reduced-motion: reduce)');
  const mic = ambientInput(signal, active => logo?.setAttribute('aria-pressed', String(active)));
  const options = { signal };
  let paused = false;
  function availability() {
    const disabled = paused || reduced.matches || doc.hidden;
    if (disabled) mic.stop();
    logo?.setAttribute('aria-disabled', String(disabled));
    return !disabled;
  }
  function toggle() {
    if (availability()) mic.toggle();
  }
  if (logo) {
    const attributes = ['role', 'aria-label', 'aria-pressed', 'aria-disabled', 'tabindex'];
    const saved = attributes.map(name => logo.getAttribute(name));
    signal.addEventListener('abort', () => {
      attributes.forEach((name, i) => {
        if (saved[i] === null) logo.removeAttribute(name);
        else logo.setAttribute(name, saved[i]);
      });
    }, { once: true });
    logo.setAttribute('role', 'button');
    logo.setAttribute('aria-label', 'Ambient microphone');
    logo.setAttribute('aria-pressed', 'false');
    logo.tabIndex = 0;
    logo.addEventListener('click', () => {
      toggle();
      canvas.focus({ preventScroll: true });
    }, options);
  }
  doc.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key.toLowerCase() !== 'm' &&
        !(event.target === logo && (event.key === 'Enter' || event.key === ' '))) return;
    event.preventDefault();
    if (!event.repeat) toggle();
  }, options);
  doc.addEventListener('visibilitychange', availability, options);
  reduced.addEventListener('change', availability, options);
  win.addEventListener('pagehide', mic.stop, options);
  availability();
  return {
    sample: mic.sample,
    onPause(value) { paused = value; availability(); },
  };
}

export function presentColony(host, state, { stylesheet, field = treeField, ...settings } = {}) {
  host.present(signal => {
    const input = field(state, settings);
    const trace = growthTrace(input);
    return canvasStage({
      label: 'Space colonization in three dimensions',
      signal,
      setup(canvas, invalidate) {
        canvas.tabIndex = 0;
        canvas.setAttribute('aria-description', 'Move the mouse over buds, click or tap to play the piano. Click once if audio needs activation. Drag or hold arrow keys to orbit. Press M or tap the logo to toggle the microphone. Space pauses and stops sound. Double-click the background or press R to replay growth.');
        const mic = microphone(canvas, signal);
        const piano = budPiano(canvas.ownerDocument, signal, invalidate);
        const renderer = createRenderer(canvas, trace);
        let flow = rotationFlow(trace), reduced = false;
        const advance = orbit(canvas, signal, invalidate, trace.duration, {
          releaseTime: time => flow.releaseTime(visibleAt(trace, time)),
          pick: renderer.pick,
          onPlay: (node, hover) => piano.play(node, trace.votes[node], hover),
          onPause(paused) { mic.onPause(paused); piano.stop(); },
        });
        const anchors = input.circular && circleAnchors(trace.roots);
        return {
          draw(frame) {
            const { camera, time, moving, scale, angularVelocity, paused } = advance(frame);
            if (frame.reduced && !reduced) flow = rotationFlow(trace);
            reduced = frame.reduced;
            if (anchors) flow.pin(anchors(frame, camera, scale));
            const cut = visibleAt(trace, time);
            const internal = piano.sample(reduced);
            const ambient = !paused && !reduced && mic.sample();
            const spectrum = ambient && internal ? [ambient, internal] : ambient || internal;
            const settling = !paused && !reduced && flow.advance(frame.delta, angularVelocity, cut, spectrum);
            renderer.draw(frame, camera, cut, scale, flow, piano.active);
            return moving || settling || !!internal;
          },
          dispose: renderer.dispose,
        };
      },
    });
  }, stylesheet);
}

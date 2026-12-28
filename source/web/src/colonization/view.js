import { canvasStage } from '../components/canvas-stage.js';
import { bankField } from './field.js';
import { growthTrace, visibleAt } from './trace.js';
import { spatialTrace } from './spatial.js';
import { circleAnchors } from './circle.js';
import { rotationFlow } from './flow.js';
import { ambientInput } from './ambient.js';
import { budPiano } from './piano.js';
import { primePredictor } from './predictor.js';
import { memoryStore } from './storage.js';
import { collectivePlayer } from './collective.js';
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
        canvas.setAttribute('aria-description', 'Hover, click or tap a bud to play and start piano replies. Click once if audio needs activation. Drag or hold arrow keys to orbit. Press M or tap the logo to toggle the microphone. Space pauses and stops sound. Double-click the background or press R to replay growth.');
        const mic = microphone(canvas, signal);
        const { spin, axialSpeed } = input;
        let phase = 0, flow = rotationFlow(trace, { spin, axialSpeed }), cut, reduced = false, paused = false;
        const win = canvas.ownerDocument.defaultView;
        const medium = () => ({
          viscosity: flow.viscosity, slip: flow.slip, releaseTime: () => flow.releaseTime(cut),
        });
        const store = memoryStore(win, trace, medium);
        const collective = import.meta.env?.MODE === 'production' && field === bankField
          ? collectivePlayer(win, medium) : undefined;
        const predictor = primePredictor(trace, () => flow, store, collective);
        const piano = budPiano(canvas.ownerDocument, signal, invalidate, {
          zeroSpectrum,
          onInput(node, now) {
            if (!paused) predictor.observe(node, now);
            return predictor.running;
          },
          onStop: predictor.stop,
        });
        const renderer = createRenderer(canvas, trace, focusPrime);
        const advance = orbit(canvas, signal, invalidate, trace.duration, {
          focus: trace.positions?.get(focusPrime),
          releaseTime: time => flow.releaseTime(visibleAt(trace, time)),
          pick: renderer.pick,
          onPlay: (node, hover) => piano.play(node, trace.votes[node], hover),
          onPause(value) { paused = value; mic.onPause(value); piano.stop(); },
        });
        const anchors = input.circular && circleAnchors(input.roots);
        return {
          draw(frame, now) {
            const { camera, time, moving, scale, angularVelocity, running } = advance(frame);
            if (frame.reduced && !reduced) {
              piano.stop();
              flow = rotationFlow(trace, { spin, axialSpeed });
            }
            reduced = frame.reduced;
            // Advance the shadow and the fluid on the same signed zero clock.
            if (running && spin) phase = (phase + spin * frame.delta) % (2 * Math.PI);
            if (anchors) flow.pin(anchors({
              width: win.innerWidth || frame.width, height: win.innerHeight || frame.height,
            }, camera, scale, phase));
            cut = visibleAt(trace, time);
            const internal = piano.sample(reduced);
            const ambient = !paused && !reduced && mic.sample();
            const spectrum = ambient && internal ? [ambient, internal] : ambient || internal;
            const settling = !paused && !reduced &&
              flow.advance(frame.delta, angularVelocity, cut, spectrum, predictor.pressure, running);
            function predict(visible) {
              const next = predictor.advance(now, visible, flow.activity);
              if (next && piano.answer(next)) predictor.reply(now);
              return next;
            }
            renderer.draw(frame, camera, cut, scale, flow, piano.active, predictor.running ? predict : undefined);
            piano.spatialize(camera, renderer.position);
            return moving || settling || !!internal || predictor.running;
          },
          dispose: renderer.dispose,
        };
      },
    });
  }, stylesheet);
}

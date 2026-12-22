import { createChamber } from '../chamber/index.js';
import { button } from './icons.js';

export class LocusStage extends HTMLElement {
  connectedCallback() {
    this.innerHTML =
      '<canvas aria-label="Rotating Bézier surface, modular orbits, zero locus and ring of closed points of Spec ℤ" role="img" aria-description="Closed points carry the cofinite Zariski topology. Solid sieve nodes lie in the selected zero locus. Hollow nodes form the visible part of its principal open. Drag to rotate, scroll to zoom, and use the arrow keys to step between closed points."></canvas>' +
      '<div class="loading" role="progressbar" aria-label="Loading zeta ordinates" aria-valuemin="0" aria-valuemax="100"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="47" opacity=".14"/><circle class="progress" cx="50" cy="50" r="47" pathLength="1" transform="rotate(-90 50 50)"/>' +
      Array.from(
        { length: 16 },
        (_, i) => '<ellipse cx="50" cy="50" rx="35" ry="13" transform="rotate(' + i * 11.25 + ' 50 50)"/>',
      ).join('') +
      '</svg></div>';
  }
  get inputState() {
    return this.engine?.snapshot() ?? null;
  }
  restoreInputState(state) {
    this.engine.restoreInputState(state);
  }
  reserveInputs(count) {
    this.engine.reserveInputs(count);
  }
  setInput(index, value) {
    return this.engine.setInput(index, value);
  }
  progress(fraction, ready) {
    // The four sets of ellipses brighten as their prerequisites arrive.
    const layers = ['closedPoints', 'orbits', 'zeroLocus', 'bezier'];
    this.querySelectorAll('.loading ellipse').forEach((line, i) => {
      line.setAttribute('opacity', ready.has(layers[i % 4]) ? '1' : '.28');
    });
    this.querySelector('.loading').setAttribute('aria-valuenow', Math.round(100 * fraction));
    this.querySelector('.progress').setAttribute('stroke-dasharray', fraction + ' 1');
  }
  mount(banks, score, onFrame) {
    this.engine = createChamber({
      banks,
      field: this.querySelector('canvas'),
      points: score.points,
      dayTicks: score.ticks,
      onFrame,
    });
  }
  fail() {
    this.querySelector('.loading').outerHTML = button('retry', 'Reload spectrum', 'retry');
  }
  disconnectedCallback() {
    this.engine?.dispose();
    this.engine = null;
  }
}

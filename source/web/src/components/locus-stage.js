import { createChamber } from '../chamber/index.js';
import { button } from './icons.js';

export class LocusStage extends HTMLElement {
  connectedCallback() {
    this.innerHTML =
      '<canvas aria-label="Rotating Bézier surface, modular orbits, zero locus and ring of closed points of Spec ℤ" role="img" aria-description="Closed points carry the cofinite Zariski topology. Solid sieve nodes lie in the selected zero locus. Hollow nodes form the visible part of its principal open. Drag to rotate, scroll to zoom, and use the arrow keys to step between closed points."></canvas>' +
      '<div class="loading" role="progressbar" aria-label="Loading zeta ordinates" aria-valuemin="0" aria-valuemax="100"></div>';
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
  progress(fraction) {
    this.querySelector('.loading').setAttribute('aria-valuenow', Math.round(100 * fraction));
  }
  mount(banks, onFrame) {
    this.engine = createChamber({
      banks,
      field: this.querySelector('canvas'),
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

import { createPlayer } from '../chamber/index.js';
import { draw } from '../chamber/polar.js';

export class LocusStage extends HTMLElement {
  connectedCallback() {
    this.innerHTML =
      '<canvas role="img" aria-description="A helix of zeta zeros. Each point marks a selected prime modulo 88. Its ray follows the corresponding piano key."></canvas>';
    const field = this.querySelector('canvas');
    field.setAttribute('aria-label', this.ownerDocument.title);
    // Draw the helix while the spectrum loads.
    const empty = new Float64Array(88);
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const redraw = () => {
      if (this.engine) this.engine.refresh();
      else draw(field, empty, dark.matches);
    };
    this.observer = new ResizeObserver(redraw);
    this.observer.observe(field);
    redraw();
  }
  get inputState() {
    return this.engine?.snapshot() ?? null;
  }
  mount(banks, onFrame, onError) {
    this.release();
    this.engine = createPlayer({ banks, field: this.querySelector('canvas'), onFrame, onError });
  }
  release() {
    this.engine?.dispose();
    this.engine = null;
  }
  disconnectedCallback() {
    this.observer?.disconnect();
    this.release();
  }
}

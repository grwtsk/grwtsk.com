import { createPlayer } from '../chamber/index.js';
import { draw } from '../chamber/polar.js';
import { localSeconds } from '../chamber/score/time.js';

export class LocusStage extends HTMLElement {
  connectedCallback() {
    this.innerHTML =
      '<canvas role="img" aria-description="A 24-hour frequency clock. The red hand shows local time. The 88 bars run clockwise from A0 at the top to C8. Each bar follows the sound of its piano key."></canvas>';
    const field = this.querySelector('canvas');
    field.setAttribute('aria-label', this.ownerDocument.title);
    // The clock is usable while the spectrum downloads and before Play.
    const empty = new Float64Array(88);
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const redraw = () => {
      if (this.engine) this.engine.refresh();
      else draw(field, empty, localSeconds(), dark.matches);
    };
    this.observer = new ResizeObserver(redraw);
    this.observer.observe(field);
    this.ticker = setInterval(() => {
      if (!this.engine?.running && !document.hidden) redraw();
    }, 1000);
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
    clearInterval(this.ticker);
    this.release();
  }
}

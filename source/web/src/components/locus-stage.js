import { createChamber } from '../chamber/index.js';

export class LocusStage extends HTMLElement {
  connectedCallback() {
    this.innerHTML =
      '<canvas role="img" aria-label="Zero Locus" aria-description="A 24-hour score of prime gaps. The surface shows weighted zeta ordinates rotating in logarithmic time."></canvas>';
  }
  get inputState() {
    return this.engine?.snapshot() ?? null;
  }
  mount(banks, onFrame, onError) {
    this.engine = createChamber({ banks, field: this.querySelector('canvas'), onFrame, onError });
  }
  release() {
    this.engine?.dispose();
    this.engine = null;
  }
  disconnectedCallback() {
    this.release();
  }
}

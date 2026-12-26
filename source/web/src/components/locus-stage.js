import { createPlayer } from '../chamber/index.js';

export class LocusStage extends HTMLElement {
  connectedCallback() {
    this.innerHTML =
      '<canvas role="img" aria-description="A 24-hour score of prime gaps. The outer dots mark primes. The inner arcs and the sound share every weighted zeta ordinate in the active aperture."></canvas>';
    this.querySelector('canvas').setAttribute('aria-label', this.ownerDocument.title);
  }
  get inputState() {
    return this.engine?.snapshot() ?? null;
  }
  mount(banks, onFrame, onError) {
    this.engine = createPlayer({ banks, field: this.querySelector('canvas'), onFrame, onError });
  }
  release() {
    this.engine?.dispose();
    this.engine = null;
  }
  disconnectedCallback() {
    this.release();
  }
}

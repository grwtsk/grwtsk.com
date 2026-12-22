import { button } from './icons.js';

export class LayerControls extends HTMLElement {
  connectedCallback() {
    this.hidden = true;
    this.setAttribute('role', 'group');
    this.setAttribute('aria-label', 'Geometry and musical layers');
    this.innerHTML =
      button('orbit', 'Modular orbits and percussion') +
      button('graph', 'Zero locus and counterpoint', 'locus') +
      button('radial', 'Radial projection', 'projection') +
      button('inspectWaves', 'Standing wave cutaway', 'wave');
  }
  sync(state) {
    for (const item of this.children) {
      const active = String(state[item.dataset.action]);
      if (item.getAttribute('aria-pressed') !== active) item.setAttribute('aria-pressed', active);
    }
  }
}

import { button } from './icons.js';

export class LayerControls extends HTMLElement {
  connectedCallback() {
    this.hidden = true;
    this.setAttribute('role', 'group');
    this.setAttribute('aria-label', 'Layers and view');
    this.innerHTML =
      button('orbit', 'Modular orbits and percussion') +
      button('graph', 'Zero locus and counterpoint', 'locus') +
      button('radial', 'Radial projection', 'projection') +
      button('inspectWaves', 'Standing wave cutaway', 'wave') +
      button('reset', 'Reset chamber view and cursor', 'knot') +
      button('save', 'Download current geometry as SVG') +
      (document.fullscreenEnabled ? button('fullscreen', 'Enter fullscreen') : '');
  }
  sync(state) {
    for (const item of this.children) {
      if (!(item.dataset.action in state)) continue;
      const active = String(state[item.dataset.action]);
      if (item.getAttribute('aria-pressed') !== active) item.setAttribute('aria-pressed', active);
    }
  }
}

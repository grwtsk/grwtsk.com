import { loadSpectrum } from '../domain/spectrum.js';
import { setIcon } from './icons.js';

const shortcuts = {
  play: ' ',
  reset: 'home',
  invert: 'd',
  save: 'p',
  volume: 'm',
  orbit: 'a',
  graph: 's',
  radial: 'r',
  inspectWaves: 'w',
};

export class ZeroLocusApp extends HTMLElement {
  connectedCallback() {
    this.life = new AbortController();
    const { signal } = this.life;
    this.innerHTML =
      '<locus-stage></locus-stage>' +
      '<div class="dock">' +
      '<button type="button" data-action="controls" aria-label="GRWTSK controls" aria-expanded="false" aria-controls="chamber-controls" disabled>' +
      '<span class="footer-logo" aria-hidden="true"></span></button>' +
      '<div id="chamber-controls" hidden>' +
      '<score-transport role="group" aria-label="Playback"></score-transport>' +
      '<layer-controls id="chamber-layers"></layer-controls></div></div>';
    this.logo = this.querySelector('[data-action="controls"]');
    this.panel = this.querySelector('#chamber-controls');
    this.stage = this.querySelector('locus-stage');
    this.transport = this.querySelector('score-transport');
    this.layers = this.querySelector('layer-controls');
    this.addEventListener('seek', (event) => this.stage.engine?.seek(event.detail), { signal });
    this.addEventListener('click', (event) => this.activate(event.target.closest('button')?.dataset.action), {
      signal,
    });
    this.addEventListener(
      'pointerdown',
      (event) => {
        if (!this.panel.hidden && !event.target.closest('.dock')) this.showControls(false);
      },
      { signal },
    );
    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'Escape' || this.panel.hidden) return;
        if (!this.layers.hidden) {
          this.showLayers(false);
          this.transport.layers.focus();
        } else {
          this.showControls(false);
          this.logo.focus();
        }
      },
      { signal },
    );
    document.addEventListener(
      'fullscreenchange',
      () => {
        const full = document.fullscreenElement === this;
        setIcon(
          this.querySelector('[data-action="fullscreen"]'),
          full ? 'exit' : 'fullscreen',
          full ? 'Exit fullscreen' : 'Enter fullscreen',
        );
      },
      { signal },
    );
    this.load(signal);
  }
  async load(signal) {
    this.setAttribute('aria-busy', 'true');
    try {
      const banks = await loadSpectrum({
        signal,
        onProgress: (fraction) => this.stage.progress(fraction),
      });
      if (signal.aborted) return;
      this.stage.mount(banks, (state) => {
        if (!this.hasAttribute('data-ready')) {
          this.logo.disabled = false;
          this.toggleAttribute('data-ready', true);
          this.setAttribute('aria-busy', 'false');
          this.stage.querySelector('.loading')?.remove();
        }
        this.toggleAttribute('data-dark', state.dark);
        const busy = String(Boolean(state.pending));
        if (this.stage.getAttribute('aria-busy') !== busy) this.stage.setAttribute('aria-busy', busy);
        this.transport.sync(state);
        this.layers.sync(state);
      });
    } catch (error) {
      if (signal.aborted) return;
      console.error('Could not initialize Zero Locus', error);
      this.setAttribute('aria-busy', 'false');
      this.stage.fail();
    }
  }
  showControls(open) {
    if (!open) this.showLayers(false);
    this.panel.hidden = !open;
    this.logo.setAttribute('aria-expanded', String(open));
  }
  showLayers(open) {
    this.transport.querySelector('.timeline').hidden = open;
    this.layers.hidden = !open;
    this.transport.layers.setAttribute('aria-expanded', String(open));
  }
  activate(action) {
    if (action === 'retry') {
      location.reload();
      return;
    }
    if (!this.stage.engine) return;
    if (action === 'controls') this.showControls(this.panel.hidden);
    else if (action === 'previous' || action === 'next')
      this.stage.engine.step(action === 'next' ? 1 : -1);
    else if (action === 'layers') this.showLayers(this.layers.hidden);
    else if (action === 'fullscreen') {
      const task = document.fullscreenElement ? document.exitFullscreen() : this.requestFullscreen();
      task.catch(() => {
        /* The embedding document may disallow fullscreen. */
      });
    } else if (shortcuts[action]) this.stage.engine.command(shortcuts[action]);
  }
  disconnectedCallback() {
    this.life.abort();
    this.removeAttribute('data-ready');
    this.removeAttribute('data-dark');
  }
}

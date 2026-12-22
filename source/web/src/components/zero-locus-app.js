import { closedPoints, loadSpectrum } from '../domain/spectrum.js';
import { scoreMap } from '../domain/score-map.js';
import { button, setIcon } from './icons.js';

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
      '<div class="tools">' +
      button('reset', 'Reset chamber view and cursor', 'knot') +
      '<div>' +
      button('save', 'Download current geometry as SVG') +
      button('invert', 'Invert ink and paper') +
      (document.fullscreenEnabled ? button('fullscreen', 'Enter fullscreen') : '') +
      '</div></div>' +
      '<score-transport role="group" aria-label="Playback"></score-transport><layer-controls></layer-controls>';
    this.stage = this.querySelector('locus-stage');
    this.transport = this.querySelector('score-transport');
    this.layers = this.querySelector('layer-controls');
    this.addEventListener('seek', (event) => this.seek(event.detail), { signal });
    this.addEventListener('click', (event) => this.activate(event.target.closest('button')?.dataset.action), {
      signal,
    });
    this.addEventListener(
      'pointerdown',
      (event) => {
        if (!event.target.closest('layer-controls,[data-action="layers"]')) this.showLayers(false);
      },
      { signal },
    );
    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape' && !this.layers.hidden) {
          this.showLayers(false);
          this.transport.layers.focus();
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
        onProgress: (fraction, ready) => this.stage.progress(fraction, ready),
      });
      if (signal.aborted) return;
      this.score = scoreMap(closedPoints(banks.spectralSamples));
      this.transport.bind(this.score);
      this.stage.mount(banks, this.score, (state) => {
        if (!this.hasAttribute('data-ready')) {
          this.toggleAttribute('data-ready', true);
          this.setAttribute('aria-busy', 'false');
          this.stage.querySelector('.loading')?.remove();
        }
        this.toggleAttribute('data-dark', state.dark);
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
  showLayers(open) {
    this.layers.hidden = !open;
    this.transport.layers.setAttribute('aria-expanded', String(open));
  }
  seek(index) {
    const { points } = this.score;
    this.stage.engine.seek(points[Math.max(0, Math.min(index, points.length - 1))]);
  }
  activate(action) {
    if (action === 'retry') {
      location.reload();
      return;
    }
    if (!this.stage.engine) return;
    if (action === 'previous' || action === 'next')
      this.seek(this.transport.index + (action === 'next' ? 1 : -1));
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
    this.score = null;
    this.removeAttribute('data-ready');
    this.removeAttribute('data-dark');
  }
}

import { loadSpectrum } from '../domain/spectrum.js';
import { scoreMap } from '../domain/score-map.js';

export class ZeroLocusApp extends HTMLElement {
  connectedCallback() {
    this.life = new AbortController();
    const { signal } = this.life;
    this.innerHTML =
      '<locus-stage></locus-stage>' +
      '<button type="button" class="logo-control" data-action="play" aria-label="Loading" disabled>' +
      '<span class="footer-logo" aria-hidden="true"></span></button>';
    this.stage = this.querySelector('locus-stage');
    this.logo = this.querySelector('button');
    this.logo.addEventListener(
      'click',
      () => {
        if (this.stage.engine) this.stage.engine.command(' ');
        else this.load(signal);
      },
      { signal },
    );
    this.load(signal);
  }

  async load(signal) {
    this.setAttribute('aria-busy', 'true');
    this.logo.disabled = true;
    this.logo.setAttribute('aria-label', 'Loading');
    try {
      const banks = await loadSpectrum({
        signal,
        onProgress: (fraction) => {
          this.logo.style.opacity = String(0.3 + 0.7 * fraction);
        },
      });
      if (signal.aborted) return;
      this.stage.mount(banks, scoreMap(banks.points), ({ dark, running }) => {
        if (this.logo.disabled) {
          this.logo.setAttribute('aria-label', 'Play');
          this.toggleAttribute('data-ready', true);
          this.setAttribute('aria-busy', 'false');
          this.logo.style.removeProperty('opacity');
          this.logo.disabled = false;
        }
        this.toggleAttribute('data-dark', dark);
        if (this.logo.hasAttribute('data-playing') !== running) {
          this.logo.toggleAttribute('data-playing', running);
          this.logo.setAttribute('aria-label', running ? 'Pause' : 'Play');
        }
      });
    } catch (error) {
      if (signal.aborted) return;
      console.error('Could not initialize Zero Locus', error);
      this.setAttribute('aria-busy', 'false');
      this.logo.style.removeProperty('opacity');
      this.logo.setAttribute('aria-label', 'Retry loading');
      this.logo.disabled = false;
    }
  }

  disconnectedCallback() {
    this.life.abort();
    this.removeAttribute('data-ready');
    this.removeAttribute('data-dark');
  }
}

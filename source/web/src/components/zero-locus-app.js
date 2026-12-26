import { loadSpectrum } from '../domain/spectrum.js';
import { preloadOpening } from '../chamber/piano.js';

export class ZeroLocusApp extends HTMLElement {
  connectedCallback() {
    this.life = new AbortController();
    const { signal } = this.life;
    this.innerHTML =
      '<locus-stage></locus-stage>' +
      '<div class="dock"><button type="button" data-action="play" aria-label="Loading" disabled>' +
      '<span class="footer-logo" aria-hidden="true"></span></button></div>';
    this.stage = this.querySelector('locus-stage');
    this.logo = this.querySelector('button');
    this.logo.addEventListener(
      'click',
      () => {
        if (this.stage.engine) this.stage.engine.toggle();
        else this.load(signal);
      },
      { signal },
    );
    // The focused button already handles Space and Enter natively.
    document.addEventListener(
      'keydown',
      (e) => {
        if (
          e.key !== ' ' ||
          e.target !== document.body ||
          e.ctrlKey ||
          e.metaKey ||
          e.altKey ||
          e.defaultPrevented
        )
          return;
        e.preventDefault();
        if (!e.repeat) this.logo.click();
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
      const opening = preloadOpening(signal);
      const banks = await loadSpectrum({
        signal,
        onProgress: (fraction) => {
          if (!signal.aborted) this.logo.style.opacity = String(0.3 + 0.6 * fraction);
        },
      });
      if (signal.aborted) return;
      this.stage.mount(
        { ...banks, opening },
        ({ dark, running, pending }) => {
          this.toggleAttribute('data-dark', dark);
          if (pending && this.logo.disabled) return;
          if (this.logo.disabled) {
            this.toggleAttribute('data-ready', true);
            this.setAttribute('aria-busy', 'false');
            this.logo.style.removeProperty('opacity');
            this.logo.disabled = false;
            this.logo.setAttribute('aria-label', 'Play');
          }
          if (this.logo.hasAttribute('data-playing') !== running) {
            this.logo.toggleAttribute('data-playing', running);
            this.logo.setAttribute('aria-label', running ? 'Pause' : 'Play');
          }
        },
        (error) => this.fail(error),
      );
    } catch (error) {
      if (!signal.aborted) this.fail(error);
    }
  }

  fail(error) {
    console.error('Could not prepare Zero Locus', error);
    this.stage.release();
    this.toggleAttribute('data-ready', false);
    this.setAttribute('aria-busy', 'false');
    this.logo.removeAttribute('data-playing');
    this.logo.style.removeProperty('opacity');
    this.logo.setAttribute('aria-label', 'Retry loading');
    this.logo.disabled = false;
  }

  disconnectedCallback() {
    this.life.abort();
    this.removeAttribute('data-ready');
    this.removeAttribute('data-dark');
  }
}

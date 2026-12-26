import { connectInstrument, takePairing } from '../chamber/instrument.js';
import { loadSpectrum } from '../domain/spectrum.js';
import { preloadOpening } from '../chamber/piano.js';

export class ZeroLocusApp extends HTMLElement {
  connectedCallback() {
    this.pairing = takePairing();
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
        if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
        if (e.key === ' ' && e.target === document.body) {
          e.preventDefault();
          if (!e.repeat) this.logo.click();
        } else if (!this.logo.disabled && (e.key === 'ArrowRight' || e.key === 'Escape')) {
          e.preventDefault();
          if (!e.repeat) this.stage.perform(e.key === 'Escape' ? 'follow_day' : 'next_prime');
        }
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
            if (this.pairing) {
              this.poll = new AbortController();
              connectInstrument(this.pairing, cmd => this.stage.engine.command(cmd), this.poll.signal);
            }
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
    this.poll?.abort();
    this.stage.release();
    this.toggleAttribute('data-ready', false);
    this.setAttribute('aria-busy', 'false');
    this.logo.removeAttribute('data-playing');
    this.logo.style.removeProperty('opacity');
    this.logo.setAttribute('aria-label', 'Retry loading');
    this.logo.disabled = false;
  }

  disconnectedCallback() {
    this.poll?.abort();
    this.life.abort();
    this.removeAttribute('data-ready');
    this.removeAttribute('data-dark');
  }
}

import { connectInstrument, takePairing } from '../chamber/instrument.js';
import { preloadOpening } from '../chamber/piano.js';
import { loadSpectrum } from '../domain/spectrum.js';

export class ChamberView extends HTMLElement {
  connectedCallback() {
    this.pairing = takePairing();
    this.stage = this.ownerDocument.createElement('locus-stage');
    this.replaceChildren(this.stage);
    this.ownerDocument.addEventListener('keydown', this);
    this.load();
  }

  handleEvent(event) {
    if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented ||
        !event.target.matches?.('body, main')) return;
    if (event.key === ' ') {
      event.preventDefault();
      if (!event.repeat) this.toggle();
    } else if (this.ready && (event.key === 'ArrowRight' || event.key === 'Escape')) {
      event.preventDefault();
      if (!event.repeat) this.stage.perform(event.key === 'Escape' ? 'follow_day' : 'next_prime');
    }
  }

  toggle() {
    if (!this.isConnected) return;
    if (this.failed) this.load();
    else if (this.ready) this.stage.engine?.toggle();
  }

  async load() {
    this.life?.abort();
    this.life = new AbortController();
    const { signal } = this.life;
    this.failed = false;
    this.setAttribute('aria-busy', 'true');
    const fail = (error) => {
      if (signal.aborted) return;
      console.error('Could not prepare the helix', error);
      this.release();
      this.failed = true;
      this.setAttribute('aria-busy', 'false');
    };
    try {
      const opening = preloadOpening(signal);
      const banks = await loadSpectrum({ signal });
      if (signal.aborted) return;
      this.stage.mount(
        { ...banks, opening },
        ({ dark, running, pending }) => {
          if (signal.aborted) return;
          this.toggleAttribute('data-dark', dark);
          this.toggleAttribute('data-playing', running);
          if (pending || this.ready) return;
          this.ready = true;
          this.toggleAttribute('data-ready', true);
          this.setAttribute('aria-busy', 'false');
          if (this.pairing)
            void connectInstrument(this.pairing, command => this.stage.engine.command(command), signal);
        },
        fail,
      );
    } catch (error) {
      fail(error);
    }
  }

  release() {
    this.life.abort();
    this.stage.release();
    this.ready = false;
    this.removeAttribute('data-ready');
    this.removeAttribute('data-playing');
    this.removeAttribute('data-dark');
  }

  disconnectedCallback() {
    this.ownerDocument.removeEventListener('keydown', this);
    this.release();
    this.pairing = null;
    this.removeAttribute('aria-busy');
  }
}

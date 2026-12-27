import { createPlayer } from '../chamber/index.js';
import { draw } from '../chamber/polar.js';

export class LocusStage extends HTMLElement {
  connectedCallback() {
    this.innerHTML =
      '<canvas role="img" aria-description="A rotating 3D helix of zeta zeros. Each point marks a prime modulo 88. Its ray follows the sounding piano key. Space to play or pause. Select a point to solo, right arrow for the next prime, Escape for automatic playback."></canvas>';
    this.life = new AbortController();
    const { signal } = this.life;
    const field = this.querySelector('canvas');
    field.setAttribute('aria-label', this.ownerDocument.title);
    field.addEventListener('click', event => {
      const state = this.inputState;
      if (!state?.geometry) return;
      const bounds = field.getBoundingClientRect();
      const x = event.clientX - bounds.left - bounds.width / 2;
      const y = event.clientY - bounds.top - bounds.height / 2;
      let hit, nearest = event.pointerType === 'touch' ? 22 : 13;
      for (const mark of state.geometry.marks) {
        const distance = Math.hypot(mark.x - x, mark.y - y);
        if (distance < nearest) { nearest = distance; hit = mark; }
      }
      if (state.mode === 'step') this.perform(hit ? 'follow_day' : 'next_prime');
      else if (hit) this.perform('select_prime', hit.prime);
    }, { signal });
    // Draw the helix while the spectrum loads.
    const empty = new Float64Array(88);
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const redraw = () => {
      if (signal.aborted) return;
      if (this.engine) this.engine.refresh();
      else draw(field, empty, dark.matches);
    };
    this.observer = new ResizeObserver(redraw);
    this.observer.observe(field);
    redraw();
  }
  perform(name, prime) {
    this.engine?.command({ name, prime }).catch(error => {
      if (error.name !== 'AbortError') console.warn('Could not select the crossing', error);
    });
  }
  get inputState() {
    return this.engine?.snapshot() ?? null;
  }
  mount(banks, onFrame, onError) {
    this.release();
    const cue = /^#prime=([1-9]\d{0,5})$/.exec(location.hash);
    this.engine = createPlayer({
      banks, field: this.querySelector('canvas'), onFrame, onError,
      initialPrime: cue ? Number(cue[1]) : undefined,
    });
  }
  release() {
    this.engine?.dispose();
    this.engine = null;
  }
  disconnectedCallback() {
    this.life.abort();
    this.observer.disconnect();
    this.release();
    const field = this.querySelector('canvas');
    field.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
    field.width = field.height = 0;
    field.remove();
  }
}

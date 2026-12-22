import { button, setIcon } from './icons.js';
import { finishAt } from '../chamber/score/predictor.js';

// One sample per visible column of ink. Evaluate the same signed channel
// as the surface, in the integer coordinates used by the range input.
function waveform(knots, columns) {
  const values = new Float64Array(columns);
  let peak = 0;
  for (let i = 0; i < columns; i++) {
    const n = 2 + Math.round(((finishAt - 2) * i) / (columns - 1));
    const u = Math.log(n);
    let value = 0;
    for (let k = 0; k < knots.length; k += 4) value -= knots[k + 2] * Math.cos(knots[k + 1] * u);
    values[i] = value;
    peak = Math.max(peak, Math.abs(value));
  }
  if (peak > 0) {
    for (let i = 0; i < columns; i++) values[i] /= peak;
  }
  return values;
}

export class ScoreTransport extends HTMLElement {
  connectedCallback() {
    this.innerHTML =
      '<div class="transport">' +
      button('previous', 'Previous closed point') +
      button('play', 'Play') +
      button('next', 'Next closed point') +
      '</div>' +
      '<div class="timeline"><canvas aria-hidden="true"></canvas><input type="range" aria-label="Integer along the spectrum" min="2" step="1" value="2"></div>' +
      '<div class="mix">' +
      button('volume', 'Mute') +
      button('invert', 'Invert ink and paper') +
      button('layers', 'Layers') +
      '</div>';
    this.play = this.querySelector('[data-action="play"]');
    this.volume = this.querySelector('[data-action="volume"]');
    this.layers = this.querySelector('[data-action="layers"]');
    this.layers.setAttribute('aria-expanded', 'false');
    this.layers.setAttribute('aria-controls', 'chamber-layers');
    this.slider = this.querySelector('input');
    this.slider.max = finishAt;
    this.preview = false;
    this.anchor = 2;
    this.updateCursor(this.anchor);
    this.wave = this.querySelector('canvas');
    this.slider.oninput = () => {
      this.preview = true;
      this.updateCursor(this.slider.valueAsNumber);
    };
    this.slider.onchange = () => {
      this.preview = false;
      this.dispatchEvent(new CustomEvent('seek', { bubbles: true, detail: this.slider.valueAsNumber }));
    };
    this.slider.onpointercancel = this.slider.onblur = () => {
      if (this.preview) this.updateCursor(this.anchor);
      this.preview = false;
    };
    this.observer = new ResizeObserver(() => this.scheduleWave());
    this.observer.observe(this.wave);
  }
  disconnectedCallback() {
    this.observer.disconnect();
    cancelAnimationFrame(this.scheduled);
    this.scheduled = null;
    this.knots = null;
    this.windowKey = null;
    this.levels = null;
    this.dark = undefined;
    this.pending = undefined;
  }
  updateCursor(n) {
    this.slider.value = n;
    this.style.setProperty('--position', (100 * (n - 2)) / (finishAt - 2) + '%');
  }
  sync({ running, muted, anchor, dark, knots, windowKey, pending }) {
    setIcon(this.play, running ? 'pause' : 'play', running ? 'Pause' : 'Play');
    setIcon(this.volume, muted ? 'muted' : 'volume', muted ? 'Unmute' : 'Mute');
    this.anchor = Math.max(2, Math.min(finishAt, Math.floor(anchor)));
    if (!this.preview && this.slider.valueAsNumber !== this.anchor) this.updateCursor(this.anchor);
    if (this.pending !== pending) {
      this.pending = pending;
      this.wave.style.opacity = pending ? '0.38' : '1';
    }
    if (this.windowKey !== windowKey || this.dark !== dark || Boolean(knots) !== Boolean(this.knots)) {
      if (this.windowKey !== windowKey || !knots) this.levels = null;
      this.windowKey = windowKey;
      this.knots = knots;
      this.dark = dark;
      this.scheduleWave();
    }
  }
  scheduleWave() {
    if (this.scheduled != null) return;
    this.scheduled = requestAnimationFrame(() => {
      this.scheduled = null;
      this.drawWave();
    });
  }
  drawWave() {
    const w = this.wave.clientWidth,
      h = this.wave.clientHeight;
    if (w === 0 || h === 0) return;
    const ratio = window.devicePixelRatio || 1;
    this.wave.width = Math.round(w * ratio);
    this.wave.height = Math.round(h * ratio);
    const ctx = this.wave.getContext('2d');
    ctx.scale(ratio, ratio);
    ctx.fillStyle = this.dark ? '#fff' : '#1e1e1e';
    ctx.globalAlpha = 0.25;
    ctx.fillRect(0, h / 2, w, 1);
    if (!this.knots?.length) return;
    const columns = Math.max(2, Math.min(480, Math.floor(w / 3)));
    if (this.levels?.length !== columns) this.levels = waveform(this.knots, columns);
    this.levels.forEach((level, i) => {
      ctx.globalAlpha = 0.45 + 0.5 * Math.abs(level);
      ctx.fillRect(Math.round((i * (w - 1)) / (columns - 1)), h / 2, 1, -level * (h / 2 - 1));
    });
  }
}

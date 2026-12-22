import { button, setIcon } from './icons.js';

export class ScoreTransport extends HTMLElement {
  connectedCallback() {
    this.innerHTML =
      '<div class="transport">' +
      button('previous', 'Previous closed point') +
      button('play', 'Play') +
      button('next', 'Next closed point') +
      '</div>' +
      '<div class="timeline"><canvas aria-hidden="true"></canvas><input type="range" aria-label="Closed point in the day score" min="0" step="1" value="0"></div>' +
      '<div class="mix">' +
      button('volume', 'Mute') +
      button('layers', 'Layers') +
      '</div>';
    this.play = this.querySelector('[data-action="play"]');
    this.volume = this.querySelector('[data-action="volume"]');
    this.layers = this.querySelector('[data-action="layers"]');
    this.layers.setAttribute('aria-expanded', 'false');
    this.slider = this.querySelector('input');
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
      this.preview = false;
    };
    this.observer = new ResizeObserver(() => this.drawWave());
    this.observer.observe(this.wave);
  }
  disconnectedCallback() {
    this.observer.disconnect();
    this.score = null;
  }
  bind(score) {
    this.score = score;
    this.slider.max = score.points.length - 1;
    this.updateCursor(0);
    this.drawWave();
  }
  updateCursor(index) {
    const p = this.score.points[index];
    this.slider.value = index;
    this.slider.setAttribute('aria-valuetext', 'Closed point (' + p + ')');
    this.style.setProperty('--position', (100 * index) / this.slider.max + '%');
  }
  sync({ running, muted, anchor, dark }) {
    setIcon(this.play, running ? 'pause' : 'play', running ? 'Pause' : 'Play');
    setIcon(this.volume, muted ? 'muted' : 'volume', muted ? 'Unmute' : 'Mute');
    this.index = this.score.rank(anchor);
    if (!this.preview && this.slider.valueAsNumber !== this.index) this.updateCursor(this.index);
    if (this.dark !== dark) {
      this.dark = dark;
      this.drawWave();
    }
  }
  drawWave() {
    if (!this.score) return;
    const w = this.wave.clientWidth,
      h = this.wave.clientHeight;
    if (w === 0) return;
    const ratio = window.devicePixelRatio || 1;
    this.wave.width = Math.round(w * ratio);
    this.wave.height = Math.round(h * ratio);
    const ctx = this.wave.getContext('2d');
    ctx.scale(ratio, ratio);
    ctx.fillStyle = this.dark ? '#fff' : '#1e1e1e';
    const samples = Math.max(1, Math.floor(w / 3));
    const peaks = this.score.waveform(samples);
    peaks.forEach((level, i) => {
      const size = 2 + level * (h - 4);
      ctx.globalAlpha = 0.28 + 0.65 * level;
      ctx.fillRect(Math.round(((i + 0.5) * w) / samples), (h - size) / 2, 1, size);
    });
  }
}

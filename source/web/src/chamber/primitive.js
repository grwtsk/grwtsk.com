import { finishAt, span } from './score/predictor.js';
import { apertureWeight } from './score/sweep.js';

export const sampleRate = 16_000;
const tau = 2 * Math.PI;
const maxHz = 4400;

export function createFrame({ sample, high, points }, p, next = p) {
  const firstHz = 17 * sample[0].g;
  const top = Math.min(17 * high, maxHz);
  const power = top === maxHz ? Math.log(top / firstHz) / Math.log(high / sample[0].g) : 1;
  const logP = Math.log(p);
  const logGap = Math.log(next) - logP;
  const modes = sample.map(({ rank, g }) => {
    const w = apertureWeight(g, high);
    const phase = (g * logP + Math.PI) % tau;
    // Interpolate the endpoint phases by their short arc, without winding
    // millions of radians between consecutive crossings.
    const step = g * logGap;
    const delta = Math.atan2(Math.sin(step), Math.cos(step));
    // Compress log frequency only when needed. Radius follows the same
    // mapping. With no compression the amplitude reduces to w(1+cos φ)/γ².
    const hz = power === 1 ? 17 * g : firstHz * (g / sample[0].g) ** power;
    const radius = 0.065 + 0.825 * (hz / top);
    const amplitude = (17 * w * (1 + Math.cos(phase))) / (g * hz);
    return Object.freeze({ rank, g, w, phase, delta, hz, radius, amplitude });
  });

  // Keep both endpoints in the moving half-open interval, even across a
  // long gap. Absolute positions modulo span give stationary common points.
  const first = Math.max(2, Math.min(finishAt - span + 1, Math.floor((p + next - span) / 2)));
  const visible = points.filter((q) => q >= first && q < first + span);
  return Object.freeze({ p, next, high, modes: Object.freeze(modes), points: Object.freeze(visible) });
}

// Each event is synthesized independently. No phase recurrence, buffer or
// gain state survives the event. The audio clock owns the exact boundaries.
export function synth({ modes }, duration) {
  const pcm = new Float32Array(Math.round(sampleRate * duration));
  for (const { phase, amplitude, hz } of modes) {
    const step = (tau * hz) / sampleRate;
    const coeff = 2 * Math.cos(step);
    let x = amplitude * Math.cos(phase);
    let y = amplitude * Math.cos(phase - step);
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] += x;
      const next = coeff * x - y;
      y = x;
      x = next;
    }
  }

  let peak = 0;
  const last = pcm.length - 1;
  for (let i = 0; i <= last; i++) {
    const t = i / sampleRate;
    const gate = (1 - Math.exp(-25 * t)) * Math.exp((-3.6 * t) / duration);
    pcm[i] *= gate * Math.min(1, (last - i) / (0.05 * sampleRate));
    peak = Math.max(peak, Math.abs(pcm[i]));
  }
  if (peak > 0) {
    const gain = 0.32 / peak;
    for (let i = 0; i <= last; i++) pcm[i] *= gain;
  }
  return pcm;
}

const styles = new WeakMap();

// Cache one set of conic gradients per surface. Rotate the coordinates of
// each arc instead of building a new gradient for every animation frame.
function colors(ctx, frame, dark) {
  const cached = styles.get(ctx);
  if (cached?.frame === frame && cached.dark === dark) return cached;
  const blue = dark ? '#92c7ff' : '#064cb9';
  const arcs = frame.modes.map(({ w }) => {
    const grad = ctx.createConicGradient(0, 0, 0);
    grad.addColorStop(0, blue + '00');
    grad.addColorStop(w, blue);
    grad.addColorStop(1, blue + '00');
    return grad;
  });
  const ink = dark ? '#fafafa' : '#1e1e1e';
  const red = dark ? '#ff634b' : '#ef3f26';
  const result = { frame, dark, arcs, ink, red };
  styles.set(ctx, result);
  return result;
}

function dot(ctx, r, angle, size, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(r * Math.cos(angle), r * Math.sin(angle), size, 0, tau);
  ctx.fill();
}

export function draw(canvas, frame, progress, dark) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const dpr = Math.min(globalThis.devicePixelRatio || 1, 3);
  const w = Math.round(width * dpr);
  const h = Math.round(height * dpr);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, w / 2, h / 2);
  ctx.clearRect(-w / (2 * dpr), -h / (2 * dpr), w / dpr, h / dpr);
  const { arcs, ink, red } = colors(ctx, frame, dark);
  const R = Math.min(width * 0.434, height * 0.442);
  const scale = Math.max(0.66, R / 310);
  const mix = progress * progress * (3 - 2 * progress);
  ctx.lineCap = 'round';
  ctx.lineWidth = 1.65 * scale;
  for (let k = 0; k < frame.modes.length; k++) {
    const mode = frame.modes[k];
    const r = R * mode.radius;
    const a = mode.phase - tau / 4 + mix * mode.delta;
    const length = tau * mode.w;
    ctx.save();
    ctx.rotate(a - length);
    ctx.globalAlpha = 0.68 - 0.32 * Math.sin(a);
    ctx.strokeStyle = arcs[k];
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, length);
    ctx.stroke();
    ctx.restore();
    dot(ctx, r, a, scale * (1.05 + mode.w), ink);
  }

  // Even the adjacent points 2 and 3 stay distinct on small screens.
  const unit = Math.min(scale, (R * tau) / (11 * span));
  for (const q of frame.points) {
    const angle = tau * (((q - 2) % span) / span - 0.25);
    const active = q === (progress === 1 ? frame.next : frame.p);
    dot(ctx, R, angle, unit * (active ? 7 : 3.1), active ? red : ink);
  }
}

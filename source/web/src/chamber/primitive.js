import { finishAt, span } from './score/predictor.js';
import { apertureWeight } from './score/sweep.js';
import { createSum } from './additive.js';
import { createField, drawField } from './polar.js';
import { expression } from './expression.js';

const tau = 2 * Math.PI;
const maxHz = 4400;
const c8 = 440 * 2 ** ((108 - 69) / 12);

// Cache only quantities invariant across crossings in this decoded block.
// Coalesced positions still occupy separate ranks. A rounded endpoint on or
// above the strict aperture boundary is weightless in the detector as well.
export function spectrum({ z, high }) {
  let count = z.length;
  while (count && z[count - 1] >= high) count--;
  if (!count || !(z[0] > 0)) throw new RangeError('Empty aperture');
  const firstHz = 17 * z[0];
  const top = Math.min(17 * high, maxHz);
  const power = top === maxHz ? Math.log(top / firstHz) / Math.log(high / z[0]) : 1;
  return { z, high, count, firstHz, top, power, hz: new Float64Array(count) };
}

// Each occurrence enters both sums in the same pass. No per-rank JS objects
// or oscillators survive the pass. Yield between chunks for worker fallback.
export function* createFrame(window, points, p, next, duration) {
  const { z, high, count, firstHz, top, power, hz } = window;
  const logP = Math.log(p);
  const logGap = Math.log(next) - logP;
  const field = createField(count);
  const sound = duration ? createSum(duration) : null;
  let quadrature = 0, energy = 0;
  let spill = 0, motion = 0, powerOffKey = 0;
  for (let start = 0; start < count; start += 16384) {
    const end = Math.min(start + 16384, count);
    for (let k = start; k < end; k++) {
      const g = z[k];
      const w = apertureWeight(g, high);
      const angle = g * logP + Math.PI;
      const phase = angle - tau * Math.floor(angle / tau);
      const step = g * logGap;
      const delta = step - tau * Math.round(step / tau);
      const f = hz[k] || (hz[k] = power === 1 ? 17 * g : firstHz * (g / z[0]) ** power);
      const cosine = Math.cos(phase);
      const amplitude = (17 * w * (1 + cosine)) / (g * f);
      field.add(0.065 + 0.825 * (f / top), phase, delta, w, amplitude);
      if (sound) {
        const sine = Math.sin(phase);
        const imaginary = amplitude * sine;
        sound.add(f, amplitude * cosine, imaginary);
        quadrature += imaginary;
        energy += amplitude * amplitude;
        // Measure the part the keyboard cannot place, before compression.
        // All out-of-range tones participate fully. Between adjacent keys,
        // the residual grows from zero at unison to one at half a semitone.
        const raw = 17 * g;
        let residual = amplitude;
        if (raw >= 27.5 && raw <= c8) {
          const key = 69 + 12 * Math.log2(raw / 440);
          residual *= 2 * Math.abs(key - Math.round(key));
        }
        const signed = residual * sine;
        spill += signed;
        // Opposing phases cancel. An unsigned weight here would saturate
        // the tempo control when millions of arcs move in one direction.
        motion += signed * (delta / Math.PI);
        powerOffKey += residual * residual;
      }
    }
    if (end < count) yield;
  }
  const first = Math.max(2, Math.min(finishAt - span + 1, Math.floor((p + next - span) / 2)));
  const visible = points.filter((q) => q >= first && q < first + span);
  // The normalized sine component of the full sum moves the hammer about
  // the keyboard center. Only the acoustic strike is quantized to semitones.
  const displacement = energy ? quadrature / Math.sqrt(energy) : 0;
  const pitch = 64.5 + 43.5 * Math.tanh(displacement / 2);
  const pianoKey = sound ? Math.round(pitch) : undefined;
  const pcm = sound?.finish();
  const phrasing = pcm && expression(pcm, spill, motion, powerOffKey, pitch - pianoKey);
  return { p, next, high, modes: count, points: visible, field: field.finish(), pcm, pianoKey, phrasing };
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
  const ink = dark ? '#fafafa' : '#1e1e1e';
  const red = dark ? '#ff634b' : '#ef3f26';
  const R = Math.min(width * 0.434, height * 0.442);
  const scale = Math.max(0.66, R / 310);
  const mix = progress * progress * (3 - 2 * progress);
  ctx.save();
  drawField(ctx, frame.field, R, scale, mix, dark);
  ctx.restore();

  // Even the adjacent points 2 and 3 stay distinct on small screens.
  const unit = Math.min(scale, (R * tau) / (11 * span));
  for (const q of frame.points) {
    const angle = tau * (((q - 2) % span) / span - 0.25);
    const active = q === (progress === 1 ? frame.next : frame.p);
    dot(ctx, R, angle, unit * (active ? 7 : 3.1), active ? red : ink);
  }
}

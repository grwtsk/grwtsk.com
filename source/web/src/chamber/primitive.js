import { finishAt, span } from './score/predictor.js';
import { apertureWeight } from './score/sweep.js';
import { createSum } from './additive.js';
import { createField, drawField } from './polar.js';
import { expression } from './expression.js';
import { inRange, voices } from './voices.js';

const tau = 2 * Math.PI;
const maxHz = 4400;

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

// Each rank enters the image and exactly one audio path. Allocate voice
// records only for piano frequencies, even across a six-million-rank scan.
export function* createFrame(window, points, p, next, duration) {
  const { z, high, count, firstHz, top, power, hz } = window;
  const logP = Math.log(p);
  const logGap = Math.log(next) - logP;
  const field = createField(count);
  const sound = duration ? createSum(duration) : null;
  const partials = [];
  let spill = 0, motion = 0, outsidePower = 0, outsideCount = 0;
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
      if (!sound) continue;
      // Test the physical frequency before any compression for the display.
      // An in-range partial keeps its fractional pitch, even at a unison.
      const frequency = 17 * g;
      if (inRange(frequency)) {
        partials.push({ rank: k, frequency, contribution: amplitude });
      } else {
        const signed = amplitude * Math.sin(phase);
        sound.add(f, amplitude * cosine, signed);
        spill += signed;
        motion += signed * (delta / Math.PI);
        outsidePower += amplitude * amplitude;
        outsideCount++;
      }
    }
    if (end < count) yield;
  }
  const first = Math.max(2, Math.min(finishAt - span + 1, Math.floor((p + next - span) / 2)));
  const visible = points.filter((q) => q >= first && q < first + span);
  const pcm = sound?.finish();
  const phrasing = pcm && expression(pcm, spill, motion, outsidePower);
  return { p, next, high, modes: count, points: visible, field: field.finish(),
    voices: voices(partials), outsideCount, pcm, phrasing };
}

function dot(ctx, r, angle, size, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(r * Math.cos(angle), r * Math.sin(angle), size, 0, tau);
  ctx.fill();
}

export function draw(canvas, frame, progress, dark) {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const dpr = Math.min(globalThis.devicePixelRatio || 1, 3);
  const w = Math.max(1, Math.round(width * dpr));
  const h = Math.max(1, Math.round(height * dpr));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d');
  // Compensate for rounding each bitmap dimension so CSS pixels stay square.
  ctx.setTransform(w / width, 0, 0, h / height, w / 2, h / 2);
  ctx.clearRect(-width / 2, -height / 2, width, height);
  const ink = dark ? '#fafafa' : '#1e1e1e';
  const red = dark ? '#ff634b' : '#ef3f26';
  const phi = (1 + Math.sqrt(5)) / 2;
  const outer = Math.min(width, height) / (2 * phi);
  const activeSize = 7;
  // Include the active dot in the diameter and keep adjacent rim points separate.
  const scale = Math.min(outer / 20, Math.max(0.66, outer / (310 + activeSize)));
  const unit = Math.min(scale, outer / (11 * span / tau + activeSize));
  const R = outer - activeSize * unit;
  const mix = progress * progress * (3 - 2 * progress);
  ctx.save();
  drawField(ctx, frame.field, R, scale, mix, dark);
  ctx.restore();

  for (const q of frame.points) {
    const angle = tau * (((q - 2) % span) / span - 0.25);
    const active = q === (progress === 1 ? frame.next : frame.p);
    dot(ctx, R, angle, unit * (active ? activeSize : 3.1), active ? red : ink);
  }
}

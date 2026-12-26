import { apertureWeight } from './score/sweep.js';
import { createSum } from './additive.js';
import { createConvolver } from './convolution.js';
import { createTrace } from './trace.js';
import { expression } from './expression.js';
import { inRange } from './voices.js';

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
  return { z, high, count, firstHz, power, hz: new Float64Array(count) };
}

// All modes reach both the visible spectrum and the pitch convolver.
// Only the crossings accepted by the replayed detector can sound.
export function* createFrame(window, p, next, duration, selected) {
  const { z, high, count, firstHz, power, hz } = window;
  const logP = Math.log(p);
  const logGap = Math.log(next) - logP;
  const convolver = createConvolver();
  const sound = duration ? createSum(duration) : null;
  const trace = createTrace(firstHz, 17 * high);
  let spill = 0, motion = 0, outsidePower = 0, outsideCount = 0;
  for (let start = 0; start < count; start += 16384) {
    const end = Math.min(start + 16384, count);
    for (let k = start; k < end; k++) {
      const g = z[k];
      const w = apertureWeight(g, high);
      const angle = g * logP + Math.PI;
      const phase = angle - tau * Math.floor(angle / tau);
      const f = hz[k] || (hz[k] = power === 1 ? 17 * g : firstHz * (g / z[0]) ** power);
      const cosine = Math.cos(phase);
      const amplitude = (17 * w * (1 + cosine)) / (g * f);
      const frequency = 17 * g;
      const sine = Math.sin(phase);
      const signed = amplitude * sine;
      trace.add(frequency, amplitude, cosine, sine);
      convolver.add(frequency, amplitude, signed);
      if (sound && !inRange(frequency)) {
        const step = g * logGap;
        const delta = step - tau * Math.round(step / tau);
        sound.add(f, amplitude * cosine, signed);
        spill += signed;
        motion += signed * (delta / Math.PI);
        outsidePower += amplitude * amplitude;
        outsideCount++;
      }
    }
    if (end < count) yield;
  }
  const pcm = sound?.finish();
  const phrasing = pcm && expression(pcm, spill, motion, outsidePower);
  const voices = sound ? convolver.finish(selected, p) : [];
  return { p, next, high, modes: count, trace: trace.finish(), voices, outsideCount, pcm, phrasing };
}

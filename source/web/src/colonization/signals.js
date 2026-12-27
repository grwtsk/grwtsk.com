import { Color } from 'three';

// The two opaque colors of the logo sprite, in sRGB.
export const charcoal = 0x1e1e1e;
export const white = 0xffffff;
const floor = new Color(charcoal).r;

// Every terminal growth vote enters the sum once. In reverse birth order
// every child has already been resolved before its parent is visited.
// Interior votes would double count light already carried by descendants.
export function branchSignals(trace) {
  const signals = trace.nodes.map(() => ({ rgb: [0, 0, 0], weight: 0, leaf: true }));
  for (let i = signals.length - 1; i >= 0; i--) {
    const signal = signals[i];
    const { parent } = trace.nodes[i];
    if (parent < 0) continue;
    if (signal.leaf) {
      for (const { color, weight = 1 } of trace.votes[i]) {
        signal.weight += weight;
        if (!color) continue;
        for (let j = 0; j < 3; j++) signal.rgb[j] += color[j];
      }
    }
    const up = signals[parent];
    up.leaf = false;
    up.weight += signal.weight;
    for (let j = 0; j < 3; j++) up.rgb[j] += signal.rgb[j];
  }
  return signals;
}

// A joint's channel shares are the mass-weighted means of the incoming
// shares. They stay inside the same intervals as the prime colors.
export function stretchChannels(rgb, range) {
  const total = rgb[0] + rgb[1] + rgb[2];
  if (!total) return [0, 0, 0];
  return rgb.map((value, c) => {
    const [lo, hi] = range[c];
    return Math.min(1, Math.max(0, (value / total - lo) / (hi - lo)));
  });
}

// Project the summed signal to linear sRGB luminance only for display.
// Both themes use the same channel scales. Higher luminance gives
// brighter marks on charcoal and darker marks on white.
export function displayColor({ rgb }, dark, out = new Color(), range) {
  const total = rgb[0] + rgb[1] + rgb[2];
  if (!total) return out.setHex(dark ? white : charcoal);
  const [r, g, b] = range ? stretchChannels(rgb, range) : rgb.map(n => n / total);
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const grey = dark ? 0.18 + 0.82 * luminance : 0.24 - (0.24 - floor) * luminance;
  return out.setScalar(grey);
}

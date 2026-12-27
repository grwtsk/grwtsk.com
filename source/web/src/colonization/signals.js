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

// Use the same fixed scale for buds, wires and zeros. Only the display
// adjusts luminance for contrast against the two logo backgrounds.
export function displayColor(signal, dark, out = new Color(), range) {
  const rgb = range ? stretchChannels(signal.rgb, range) : signal.rgb;
  const peak = Math.max(...rgb);
  if (!peak) return out.setHex(dark ? white : charcoal);
  const y = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / peak;
  const base = dark && y < 0.18 ? Math.max(floor, (0.18 - y) / (1 - y)) : floor;
  const gain = (dark ? 1 - base : Math.min(1 - base, (0.24 - base) / y)) / peak;
  return out.setRGB(base + gain * rgb[0], base + gain * rgb[1], base + gain * rgb[2]);
}

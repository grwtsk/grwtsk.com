import { Color, SRGBColorSpace } from 'three';

// The two opaque colors of the logo sprite, in sRGB.
export const charcoal = 0x1e1e1e;
export const white = 0xffffff;
const floor = new Color(charcoal).r;

// Each collision supplies one unit of linear light, split equally across
// channels when both collision ranks are centered.
function chromaticity(hue) {
  if (hue === null) return [1 / 3, 1 / 3, 1 / 3];
  const { r, g, b } = new Color().setHSL(hue, 1, 0.5, SRGBColorSpace);
  const total = r + g + b;
  return [r / total, g / total, b / total];
}

// Every terminal growth vote enters the sum once. In reverse birth order
// every child has already been resolved before its parent is visited.
// Interior votes would double count light already carried by descendants.
export function branchSignals(trace) {
  const colors = new Map();
  const signals = trace.nodes.map(() => ({ rgb: [0, 0, 0], weight: 0, leaf: true }));
  for (let i = signals.length - 1; i >= 0; i--) {
    const signal = signals[i];
    const { parent } = trace.nodes[i];
    if (parent < 0) continue;
    if (signal.leaf) {
      for (const { color, weight = 1 } of trace.votes[i]) {
        signal.weight += weight;
        if (!color?.mass) continue;
        const { hue, mass } = color;
        if (!colors.has(hue)) colors.set(hue, chromaticity(hue));
        const rgb = colors.get(hue);
        for (let j = 0; j < 3; j++) signal.rgb[j] += mass * rgb[j];
      }
    }
    const up = signals[parent];
    up.leaf = false;
    up.weight += signal.weight;
    for (let j = 0; j < 3; j++) up.rgb[j] += signal.rgb[j];
  }
  return signals;
}

// Keep the unbounded sums above intact. Only the display transform adjusts
// luminance so blue remains visible on charcoal and yellow on white.
export function displayColor({ rgb }, dark, out = new Color()) {
  const peak = Math.max(...rgb);
  if (!peak) return out.setHex(dark ? white : charcoal);
  const y = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / peak;
  const base = dark && y < 0.18 ? Math.max(floor, (0.18 - y) / (1 - y)) : floor;
  const gain = (dark ? 1 - base : Math.min(1 - base, (0.24 - base) / y)) / peak;
  return out.setRGB(base + gain * rgb[0], base + gain * rgb[1], base + gain * rgb[2]);
}

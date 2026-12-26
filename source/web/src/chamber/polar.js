import { camera, helix, project } from './helix.js';
import { renderScene, segments } from './scene.js';

const night = [[83, 80, 134], [166, 128, 253], [99, 142, 255], [49, 207, 250], [92, 255, 200]];
const light = [[156, 153, 185], [131, 92, 194], [60, 81, 212], [0, 118, 183], [0, 145, 121]];
function palette(colors) {
  return Array.from({ length: 256 }, (_, i) => {
    const v = i * (colors.length - 1) / 255;
    const j = Math.min(colors.length - 2, Math.floor(v));
    return colors[j].map((a, k) => (a + (v - j) * (colors[j + 1][k] - a)) / 255);
  });
}

function theme(stops, accent) {
  const colors = palette(stops);
  // Sample the reference curve at a fixed angular spacing. No time marks or grid.
  const curve = segments(16 * 384);
  let prev = helix(12);
  for (let i = 12 * 384 - 1; i >= -4 * 384; i--) {
    const point = helix(i / 384);
    curve.add(prev, point, colors[180], 0.94, 0.86);
    prev = point;
  }
  return { colors, accent, curve: curve.finish(), cache: new WeakMap() };
}
const themes = [theme(light, [0.89, 0.21, 0.1]), theme(night, [1, 0.48, 0.35])];

// A full spectral turn in its local Frenet frame. Every occupied band
// intersects the spine. Power controls height and phase bends the ribbon
// out of the radial plane. Coincident ordinates add to its optical density.
function spectrum(trace, style) {
  if (style.cache.has(trace)) return style.cache.get(trace);
  const { bins, power, real, imag } = trace;
  const peak = Math.max(...power) || 1;
  const density = Math.log1p(Math.max(...bins)) || 1;
  const lines = segments(3 * bins.length);
  let prev;
  for (let i = bins.length - 1; i >= 0; i--) {
    if (!bins[i]) { prev = null; continue; }
    const t = (i + 0.5) / bins.length - 0.5;
    const energy = Math.log1p(1e5 * power[i] / peak) / Math.log1p(1e5);
    const phase = Math.atan2(imag[i], real[i]);
    const n = 0.022 + 0.19 * energy ** 2;
    const b = n * 0.72 * Math.sin(phase);
    const color = style.colors[Math.round(44 + 211 * energy)];
    const alpha = 0.63 + 0.37 * Math.log1p(bins[i]) / density;
    const top = helix(t, n, b), core = helix(t);
    lines.add(top, core, color, alpha, 0.67);
    lines.add(core, helix(t, -0.027 * (1 - Math.cos(phase)), -b * 0.35), color, alpha * 0.68, 0.55);
    if (prev) lines.add(prev, top, color, alpha * 0.36, 0.44);
    prev = top;
  }
  const data = lines.finish();
  style.cache.set(trace, data);
  return data;
}

function notes(frame, levels, style, reduced, view) {
  const voices = frame?.voices ?? [];
  const lines = segments(2 * voices.length);
  const marks = [];
  for (const { rank, prime } of voices) {
    const t = rank / 88 - 0.5;
    const point = helix(t);
    const db = 10 * Math.log10(levels[rank]);
    const strength = Math.min(1, Math.max(0, (db + 94) / 50));
    const length = reduced ? 0.21 : 0.06 + 0.3 * strength ** 1.5;
    const focus = prime === frame.p;
    const color = focus ? style.accent : style.colors[Math.round(55 + 200 * strength)];
    const screen = project(view, point);
    const radius = (focus ? 3.2 : 2) + strength * 0.8;
    lines.add(helix(t, -length), point, color, 1, 1.28);
    lines.add(point, point, color, 1, -radius);
    marks.push({ prime, rank, strength, ...screen });
  }
  return { marks, data: lines.finish(), foreground: true };
}

export function draw(canvas, levels, dark, reduced = false, frame, history = [], queue = [],
    progress = 0.5, turn = 0) {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const ratio = Math.min(globalThis.devicePixelRatio || 1, 3);
  const w = Math.max(1, Math.round(width * ratio)), h = Math.max(1, Math.round(height * ratio));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const view = camera(width, height, turn, progress, reduced);
  const style = themes[Number(dark)];
  const layers = [{ data: style.curve }];
  // At a boundary a queued turn becomes the current one in the exact
  // same world position: offset + travel is invariant under promotion.
  for (let i = 2; i >= -2; i--) {
    const trace = i > 0 ? queue[i]?.frame.trace : i < 0 ? history.at(i) : frame?.trace;
    if (trace) layers.push({ data: spectrum(trace, style), offset: i });
  }
  const active = notes(frame, levels, style, reduced, view);
  layers.push(active);
  const renderer = renderScene(canvas, view, layers);
  return { renderer, marks: active.marks, roll: view.roll, travel: view.travel, width, height };
}

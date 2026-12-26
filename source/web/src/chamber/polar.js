import { opacity, phi, project, spine } from './helix.js';

// A fixed response keeps decays visible. Normalizing every paint to its
// loudest key would turn the end of a recording back into an attack.
function palette(colors) {
  return Array.from({ length: 256 }, (_, i) => {
    const x = i * (colors.length - 1) / 255;
    const index = Math.min(colors.length - 2, Math.floor(x));
    const a = colors[index], b = colors[index + 1];
    const rgb = a.map((c, j) => Math.round(c + (x - index) * (b[j] - c)));
    return 'rgb(' + rgb.join(',') + ')';
  });
}
const light = palette([[202, 203, 211], [131, 92, 194], [60, 81, 212], [0, 118, 183], [0, 145, 121]]);
const night = palette([[69, 70, 78], [165, 125, 242], [99, 142, 255], [45, 203, 245], [66, 246, 192]]);

const plots = new WeakMap();

// Cache the statistics of each occupied band, independent of the view.
// The inward and outward segments meet at the helix. Phase sets the
// inward extent, log power the outward extent, and density the opacity.
function plot(trace) {
  if (plots.has(trace)) return plots.get(trace);
  const { bins, power, real, imag } = trace;
  const peak = Math.max(...power) || 1;
  const density = Math.log1p(Math.max(...bins)) || 1;
  const points = [];
  for (let i = 0; i < bins.length; i++) {
    if (!bins[i]) continue;
    const d = (i + 0.5) / bins.length - 0.5;
    const energy = Math.log1p(1e5 * power[i] / peak) / Math.log1p(1e5);
    const phase = Math.atan2(imag[i], real[i]) / Math.PI;
    const inner = 1 - 0.0185 * (1 - phase);
    const outer = 1 + 0.012 + 0.135 * energy ** 2;
    points.push({
      ...project(d), inner, outer, d,
      color: Math.round(44 + 211 * energy),
      alpha: 0.64 + 0.36 * Math.log1p(bins[i]) / density,
    });
  }
  plots.set(trace, points);
  return points;
}

function spectrum(ctx, trace, radius, colors, depth) {
  if (!trace) return;
  const r = radius * phi ** -depth;
  ctx.lineWidth = 0.54;
  for (const p of plot(trace)) {
    ctx.globalAlpha = p.alpha * opacity(depth + p.d);
    ctx.strokeStyle = colors[p.color];
    ctx.beginPath();
    ctx.moveTo(r * p.inner * p.x, r * p.inner * p.y);
    ctx.lineTo(r * p.outer * p.x, r * p.outer * p.y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

export function draw(canvas, levels, dark, reduced = false, frame, history = [], queue = [], progress = 0.5) {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const dpr = Math.min(globalThis.devicePixelRatio || 1, 3);
  const w = Math.max(1, Math.round(width * dpr));
  const h = Math.max(1, Math.round(height * dpr));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(w / width, 0, 0, h / height, w / 2, h / 2);
  ctx.clearRect(-width / 2, -height / 2, width, height);
  const r = Math.min(width, height) / (2 * phi);
  const colors = dark ? night : light;
  const red = dark ? '#ff8066' : '#d63d23';
  const blue = dark ? '#74cfff' : '#1462b2';

  // The queued turn at progress 1 becomes the present turn at progress 0.
  // Integer turns preserve angle, so the endpoints join without a jump.
  const travel = reduced ? 0 : 0.5 - progress;
  spine(ctx, r, Math.hypot(width, height) / 2, Math.max(w / width, h / height), travel, blue);
  for (let i = 2; i > 0; i--) {
    spectrum(ctx, history.at(-i), r, colors, travel - i);
    spectrum(ctx, queue[i]?.frame.trace, r, colors, travel + i);
  }
  spectrum(ctx, frame?.trace, r, colors, travel);

  // Lift each piano residue onto the same turn as the active spectrum.
  for (const { rank, prime } of frame?.voices ?? []) {
    const point = project(rank / 88 - 0.5, travel);
    const x = r * point.x, y = r * point.y;
    const db = 10 * Math.log10(levels[rank]);
    const strength = Math.min(1, Math.max(0, (db + 94) / 50));
    const length = reduced ? 0.21 : 0.065 + 0.31 * strength ** 1.5;
    const focus = prime === frame.p;
    const color = focus ? red : colors[Math.round(48 + 207 * strength)];
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.lineWidth = 1.15;
    ctx.beginPath();
    ctx.moveTo(x * (1 - length), y * (1 - length));
    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, focus ? 2.7 : 1.9, 0, 2 * Math.PI);
    ctx.fill();
  }
}

import { clock, opacity, scale, wire, wrap } from './helix.js';

const tau = 2 * Math.PI;
const phi = (1 + Math.sqrt(5)) / 2;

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

const face = 'ui-monospace, "SFMono-Regular", Consolas, monospace';
const pitch = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const note = key => pitch[(key + 21) % 12] + (Math.floor((key + 21) / 12) - 1);
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const plots = new WeakMap();

// Cache the statistics of each occupied band, independent of the view.
// Radial length measures log power, the signed offset records phase and
// opacity carries multiplicity, including coincident decoded ordinates.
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
    const inner = scale(d) * (1 + 0.037 * phase);
    const outer = inner + (0.012 + 0.135 * energy ** 2) * scale(d);
    points.push({
      x: Math.sin(tau * d), y: -Math.cos(tau * d), inner, outer, d,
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

function line(ctx, x, y, a, b, width, ink) {
  ctx.strokeStyle = ink;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(a * x, a * y);
  ctx.lineTo(b * x, b * y);
  ctx.stroke();
}

function dot(ctx, x, y, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, tau);
  ctx.fill();
}

export function draw(canvas, levels, seconds, dark, reduced = false, frame, history = [], queue = [], progress = 0.5) {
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
  const ink = dark ? '#fafafa' : '#1e1e1e';
  const paper = dark ? '#1e1e1e' : '#fff';
  const minor = dark ? '#b5bac6' : '#50576a';
  const grid = dark ? '#9cb3c8' : '#61728d';
  const red = dark ? '#ff8066' : '#d63d23';
  const blue = dark ? '#74cfff' : '#1462b2';
  const size = Math.min(13, Math.max(9, r / 19));
  const stamps = [];
  const roll = wire(ctx, r, seconds, reduced, grid, blue, (...mark) => stamps.push(mark));
  ctx.save();
  ctx.rotate(tau * roll);
  // At a crossing the next trace inherits the exact radius and opacity
  // it had in the queue. Only the piano labels change at the onset.
  const travel = reduced ? 0 : 0.5 - progress;
  for (let i = 2; i > 0; i--) {
    spectrum(ctx, history.at(-i), r, colors, travel - i);
    spectrum(ctx, queue[i]?.frame.trace, r, colors, travel + i);
  }
  spectrum(ctx, frame?.trace, r, colors, travel);
  ctx.restore();

  // A stationary reference ring lets the same key stay in the same
  // place as the chamber passes. Only scheduled primes get labels.
  ctx.strokeStyle = minor;
  ctx.lineWidth = 0.65;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, tau);
  ctx.stroke();
  for (let key = 0; key < 88; key++) {
    const a = tau * key / 88;
    line(ctx, Math.sin(a), -Math.cos(a), r, r * (key % 11 ? 0.98 : 0.95), 0.7, minor);
  }
  const hour = tau * wrap(seconds) / 86400;
  const hx = Math.sin(hour), hy = -Math.cos(hour);
  for (let i = 0; i < 24; i++) {
    const a = tau * i / 24;
    line(ctx, Math.sin(a), -Math.cos(a), r * (i % 6 ? 0.56 : 0.52), r * 0.58, 0.8, minor);
  }
  line(ctx, hx, hy, r * 0.47, r * 1.04, 1, red);
  dot(ctx, r * hx, r * hy, 2.4, red);

  const boxes = [];
  ctx.textBaseline = 'middle';
  function label(text, x, y, font, color, align = 'center', alpha = 1, optional = false) {
    ctx.font = font + 'px ' + face;
    const length = ctx.measureText(text).width;
    const left = x - (align === 'left' ? 0 : align === 'right' ? length : length / 2);
    const box = { l: left - 3, r: left + length + 3, t: y - font * 0.65, b: y + font * 0.65 };
    if (optional && (box.l < 3 - width / 2 || box.r > width / 2 - 3 ||
      box.t < 3 - height / 2 || box.b > height / 2 - 3 ||
      boxes.some(b => b.r > box.l && b.l < box.r && b.b > box.t && b.t < box.b))) return;
    boxes.push(box);
    ctx.fillStyle = paper;
    ctx.globalAlpha = 0.93 * alpha;
    ctx.fillRect(box.l, box.t, box.r - box.l, box.b - box.t);
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.globalAlpha = alpha;
    ctx.fillText(text, x, y);
    ctx.globalAlpha = 1;
  }

  const voices = frame?.voices || [];
  for (const side of [-1, 1]) {
    const group = voices.filter(v => (v.rank <= 44 ? 1 : -1) === side)
      .sort((a, b) => (a.rank - b.rank) * side);
    const font = Math.min(size, height / (1.6 * group.length));
    const gap = 1.55 * font;
    const edge = Math.min(height / 2 - gap, Math.max(r * 1.17, group.length * gap / 2));
    let bottom = -edge;
    for (const [i, { rank, prime }] of group.entries()) {
      const a = tau * rank / 88;
      const x = Math.sin(a), y = -Math.cos(a);
      const db = 10 * Math.log10(levels[rank]);
      const strength = Math.min(1, Math.max(0, (db + 94) / 50));
      const color = colors[Math.round(48 + 207 * strength)];
      const length = reduced ? 0.21 : 0.065 + 0.31 * strength ** 1.5;
      const focus = prime === frame.p;
      const ty = Math.min(edge - (group.length - 1 - i) * gap, Math.max(bottom, y * r * 1.16));
      bottom = ty + gap;
      const text = prime + ' · ' + note(rank);
      ctx.font = font + 'px ' + face;
      const tx = side * Math.min(1.29 * r + 6, width / 2 - ctx.measureText(text).width - 7);
      const mark = focus ? red : color;
      line(ctx, x, y, r * (1 - length), r, 1.15, mark);
      dot(ctx, x * r, y * r, focus ? 2.7 : 1.9, mark);
      ctx.lineWidth = 0.65;
      ctx.strokeStyle = focus ? red : minor;
      ctx.beginPath();
      ctx.moveTo(r * x, r * y);
      ctx.lineTo((tx - side * 8), ty);
      ctx.lineTo(tx - side * 3, ty);
      ctx.stroke();
      label(text, tx, ty, font, focus ? red : ink, side === 1 ? 'left' : 'right');
    }
  }

  const timeSize = Math.min(42, 0.16 * r);
  const small = Math.min(size, 0.072 * r);
  label(clock(seconds), 0, 0, timeSize, ink);
  if (frame) {
    label(frame.p + ' mod 88 = ' + frame.p % 88, 0, -0.185 * r, small, red);
    label(number.format(frame.trace.count) + ' zeros', 0, 0.174 * r, small, minor);
    label('γ ' + number.format(frame.trace.low / 17) + ' – ' + number.format(frame.high),
      0, 0.174 * r + small * 1.4, small * 0.92, blue);
  }
  // Decade marks use the same logarithmic coordinate as the live bands.
  // Suppress optional captions where a key label or the clock takes priority.
  if (frame) {
    const low = frame.trace.low / 17;
    const span = Math.log(frame.high / low);
    for (let gamma = 10 ** Math.ceil(Math.log10(low)); gamma < frame.high; gamma *= 10) {
      const d = Math.log(gamma / low) / span - 0.5;
      const a = tau * (d + roll);
      const base = r * scale(travel + d);
      const x = Math.sin(a), y = -Math.cos(a);
      const radius = base - size * 1.45;
      if (radius < r * 0.52) continue;
      const fade = opacity(travel + d);
      ctx.globalAlpha = fade;
      line(ctx, x, y, base - size * 0.7, base, 0.7, blue);
      ctx.globalAlpha = 1;
      label('γ ' + number.format(gamma), radius * x, radius * y, size * 0.86,
        blue, 'center', fade, true);
    }
  }
  for (const [stamp, x, y, fade] of stamps) {
    if (Math.hypot(x, y) < 0.55 * r) continue;
    label(stamp, x, y, size * 0.92, blue, 'center', fade, true);
  }
}

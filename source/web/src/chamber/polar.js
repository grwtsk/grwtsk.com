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

function line(ctx, turns, a, b, width, ink) {
  const x = Math.sin(tau * turns), y = -Math.cos(tau * turns);
  ctx.strokeStyle = ink;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(a * x, a * y);
  ctx.lineTo(b * x, b * y);
  ctx.stroke();
}

// A0 starts at midnight. Pitch moves clockwise and level grows inward.
// The outer hour marks contain the entire instrument, including the hand.
export function draw(canvas, levels, seconds, dark, reduced = false) {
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
  const palette = dark ? night : light;
  const ink = dark ? '#fafafa' : '#1e1e1e';
  const minor = dark ? '#949498' : '#898990';
  const red = dark ? '#ff6a50' : '#eb412b';
  ctx.lineCap = 'round';

  for (let i = 0; i < 24; i++) {
    const major = i % 6 === 0;
    const thick = r * (major ? 0.013 : 0.008);
    line(ctx, i / 24, r * (major ? 0.934 : 0.968), r - thick / 2, thick, major ? ink : minor);
  }
  for (let key = 0; key < 88; key++) {
    const db = 10 * Math.log10(levels[key]);
    const intensity = Math.min(1, Math.max(0, (db + 94) / 50));
    const length = reduced ? 0.19 : 0.05 + 0.48 * intensity ** 1.5;
    line(ctx, key / 88, r * 0.85, r * (0.85 - length), r * 0.019, palette[Math.round(255 * intensity)]);
  }

  line(ctx, seconds / 86400, -0.103 * r, 0.913 * r, 0.011 * r, red);
  ctx.fillStyle = red;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.029, 0, tau);
  ctx.fill();
  ctx.fillStyle = dark ? '#1e1e1e' : '#fff';
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.011, 0, tau);
  ctx.fill();
}

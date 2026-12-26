const phi = (1 + Math.sqrt(5)) / 2;
const mean = (Math.sqrt(phi) - 1 / Math.sqrt(phi)) / Math.log(phi);
const day = 86400;
const tau = 2 * Math.PI;
const turn = 6;
const pad = n => String(n).padStart(2, '0');

export const wrap = t => t - day * Math.floor(t / day);
export const gap = (t, now) => wrap(t - now + day / 2) - day / 2;
export function clock(t) {
  const s = Math.floor(wrap(t));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(pad).join(':');
}

// Positive depth recedes. The arithmetic mean of the radius over the
// entire present revolution [-½, ½] is exactly the reference radius.
export const scale = d => phi ** -d / mean;
export const opacity = d => phi ** (-1.6 * Math.abs(d));

export function wire(ctx, r, seconds, reduced, grid, accent, label) {
  // Both pitches divide the civil day exactly. A timestamp crosses the
  // front plane once, then continues out toward the viewer.
  const now = reduced ? 0 : seconds;
  const roll = wrap(now) / 60 % 1;
  ctx.strokeStyle = grid;
  ctx.lineWidth = 0.55;
  for (let k = -12; k <= 19; k++) {
    const d = (Math.floor(now / 1.5) * 1.5 + k * 1.5 - now) / turn;
    ctx.globalAlpha = 0.36 * opacity(d);
    ctx.beginPath();
    ctx.arc(0, 0, r * scale(d), 0, tau);
    ctx.stroke();
  }
  for (let i = -12; i < 20; i++) {
    const d = i / 4;
    const fade = opacity(d + 0.125);
    ctx.lineWidth = 0.5;
    ctx.strokeStyle = grid;
    ctx.globalAlpha = 0.32 * fade;
    ctx.beginPath();
    for (let j = 0; j < 24; j++) {
      for (let k = 0; k <= 8; k++) {
        const z = d + k / 32;
        const a = tau * (roll + j / 24 + z / 8);
        const radius = r * scale(z);
        const x = radius * Math.sin(a), y = -radius * Math.cos(a);
        if (k) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
    }
    ctx.stroke();
    ctx.strokeStyle = accent;
    ctx.globalAlpha = 0.86 * fade;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    for (let k = 0; k <= 32; k++) {
      const z = d + k / 128;
      const a = tau * (roll + z);
      const radius = r * scale(z);
      ctx.lineTo(radius * Math.sin(a), -radius * Math.cos(a));
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  if (!reduced) {
    for (let i = -4; i <= 6; i++) {
      const t = Math.floor(now / 4) * 4 + 4 * i;
      const d = gap(t, now) / turn;
      const a = tau * (roll + d);
      const radius = r * scale(d);
      label(clock(t), radius * Math.sin(a), -radius * Math.cos(a), opacity(d));
    }
  }
  return roll;
}

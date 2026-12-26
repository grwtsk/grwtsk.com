export const phi = (1 + Math.sqrt(5)) / 2;
const tau = 2 * Math.PI;
const logPhi = Math.log(phi);
const mean = (Math.sqrt(phi) - 1 / Math.sqrt(phi)) / logPhi;

// One turn of H(t) = (sin(2πt), -cos(2πt), t) advances one unit in z.
// View along the axis, with exponential magnification φ^(-z). The image
// is a logarithmic spiral. Its mean radius over [-½, ½] is exactly one.
export const scale = z => phi ** -z / mean;
export const opacity = z => phi ** (-1.6 * Math.abs(z));

export function project(t, travel = 0) {
  const r = scale(t + travel);
  return { x: r * Math.sin(tau * t), y: -r * Math.cos(tau * t) };
}

// Bound linear interpolation error by max |P''| h²/8 on each interval.
// The exponential radius decreases, so the left endpoint gives the bound.
const secondDerivativeFactor = tau * tau + logPhi * logPhi;
const tolerance = 0.1; // physical pixels
export function segments(outerPixels, turns) {
  return Math.max(1, Math.ceil(turns * Math.sqrt(outerPixels * secondDerivativeFactor / (8 * tolerance))));
}

export function spine(ctx, radius, extent, pixelRatio, travel, color) {
  // Clip only outside the farthest corner or inside half a physical pixel.
  const depth = r => Math.log(radius / (r * mean)) / logPhi;
  const step = 1 / 16;
  const first = Math.floor(depth(extent + 1) / step);
  const end = Math.ceil(depth(0.5 / pixelRatio) / step);
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.8;
  for (let i = first; i < end; i++) {
    const z = i * step;
    const n = segments(radius * pixelRatio * scale(z), step);
    ctx.globalAlpha = 0.86 * opacity(z + step / 2);
    ctx.beginPath();
    for (let k = 0; k <= n; k++) {
      const { x, y } = project(z + step * k / n - travel, travel);
      if (k) ctx.lineTo(radius * x, radius * y);
      else ctx.moveTo(radius * x, radius * y);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

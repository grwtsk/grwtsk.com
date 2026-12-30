import { focusFragment } from './focus.js';

// Linear RGB throughout transport. Albedo multiplies the illumination
// received from the field. Emission has already been detected as |E|².
export const referenceDiameter = 1.5;
export const luminance = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

// Camera color rendering, after physical interference and diffusion.
// Display saturation on an amplitude scale, retaining the measured
// luminance and hue. A neutral field stays exactly neutral.
export function ambientTint(values, j) {
  const r = values[j], g = values[j + 1], b = values[j + 2];
  const y = luminance(r, g, b);
  const high = Math.max(r, g, b), span = high - Math.min(r, g, b);
  if (span > 0) {
    const gain = Math.sqrt(high / span);
    values[j] = y + gain * (r - y);
    values[j + 1] = y + gain * (g - y);
    values[j + 2] = y + gain * (b - y);
  }
  return y;
}

export function sourceAt(attributes, i, out) {
  const { color, emission, ambient, radiance } = attributes;
  const j = 3 * i;
  for (let c = 0; c < 3; c++) {
    const k = j + c;
    out[c] = emission.array[k] + color.array[k] * (ambient.array[k] + radiance.array[k]);
  }
  return out;
}

// The mean-weight sphere has unit optical depth along its diameter.
// A ray at normalized impact distance b travels D sqrt(1 - b²).
export function absorbed(diameter, b) {
  return -Math.expm1(-diameter / referenceDiameter * Math.sqrt(Math.max(0, 1 - b * b)));
}

// One white point for all visible buds and channels. Use only the local
// straight-through ray at each center, never the sum of unrelated pixels.
export function whitePoint(attributes, dots) {
  let peak = 0;
  const rgb = [0, 0, 0];
  for (const { i } of dots) {
    sourceAt(attributes, i, rgb);
    peak = Math.max(peak, luminance(rgb[0], rgb[1], rgb[2]) * absorbed(attributes.diameter.getX(i), 0));
  }
  return peak;
}

// Reinhard's white-point operator acts on luminance. Compress chroma
// toward that luminance just enough to stay in gamut, keeping the hue.
export function volumeColor(source, diameter, b, white, out) {
  const [r, g, blue] = source;
  const y = luminance(r, g, blue);
  if (!(white > 0 && y > 0)) return out.setScalar(0);
  const light = y * absorbed(diameter, b);
  const value = Math.min(1, (light + (light / white) ** 2) / (1 + light));
  const span = Math.max(r, g, blue) - y;
  const scale = span > 0 ? Math.min(value / y, (1 - value) / span) : value / y;
  return out.setRGB(value + scale * (r - y), value + scale * (g - y), value + scale * (blue - y));
}

// The same homogeneous transfer solution evaluated per ray in WebGL.
// The outer discard bounds the volume exactly, even at grazing angles.
export const volumeFragment = `
  ${focusFragment}
  varying vec3 source;
  varying float opticalDepth;
  varying float pixelDiameter;
  uniform float whitePoint;
  void main() {
    vec2 p = 2.0 * gl_PointCoord - 1.0;
    float q = dot(p, p);
    if (q > 1.0) discard;
    if (focusPass) {
      gl_FragColor = vec4(vec3(blurAmount()), 1.);
      return;
    }
    vec3 rgb = source;
    if (whitePoint > 0.0) {
      // Sample the axial ray in the pixel containing the axis.
      if (max(abs(p.x), abs(p.y)) * pixelDiameter <= 1.0) q = 0.0;
      float fraction = 1.0 - exp(-opticalDepth * sqrt(1.0 - q));
      float y = dot(source, vec3(0.2126, 0.7152, 0.0722));
      float light = y * fraction;
      float w = light / whitePoint;
      float value = min(1.0, (light + w * w) / (1.0 + light));
      float span = max(max(source.r, source.g), source.b) - y;
      float scale = value / max(y, 1e-20);
      if (span > 0.0) scale = min(scale, (1.0 - value) / span);
      rgb = vec3(value) + scale * (source - vec3(y));
    }
    gl_FragColor = vec4(rgb, 1.0);
    #include <colorspace_fragment>
  }
`;

// Buds retain the original, unfiltered complex sum at the source. Along
// the branch, each vote advances through its own nonuniform profile.
export function budField(votes) {
  const source = [0, 0], parts = [];
  let total = 0;
  for (const { field, weight = 1 } of votes) {
    if (!field || !(weight > 0)) continue;
    source[0] += weight * field.source[0];
    source[1] += weight * field.source[1];
    parts.push({ field, weight });
    total += weight;
  }
  if (!total) return;
  source[0] /= total;
  source[1] /= total;
  // The vote mixture has the weighted mean of the individual curvature
  // magnitudes. Its reciprocal square root is the source coherence radius.
  let curvature = 0;
  for (const part of parts) {
    part.weight /= total;
    curvature += part.weight * (part.field.bandwidth ?? 0) ** 2;
  }
  return { source, parts, bandwidth: Math.sqrt(curvature) };
}

// RGB and resolved excess are powers. Superpose amplitudes before taking
// the squared norm. Interpolate in the complex plane across phase wraps.
export function addWave(sum, offset, field, distance, color, level, adjacent = -1) {
  if (!level) return;
  if (field.parts && distance) {
    for (const part of field.parts)
      addWave(sum, offset, part.field, distance, color, level * part.weight ** 2, adjacent);
    return;
  }
  let x, y;
  if (field.parts) {
    [x, y] = field.source;
  } else {
    const k = field.knots;
    let lo = 0, hi = k.length / 3 - 1;
    while (hi - lo > 1) {
      const mid = (hi + lo) >> 1;
      if (k[3 * mid] > distance) hi = mid;
      else lo = mid;
    }
    const a = 3 * lo, b = 3 * hi;
    const t = (distance - k[a]) / (k[b] - k[a]);
    const u = (1 - t) * Math.sqrt(Math.max(0, k[a + 1]));
    const v = t * Math.sqrt(Math.max(0, k[b + 1]));
    x = u * Math.cos(k[a + 2]) + v * Math.cos(k[b + 2]);
    y = u * Math.sin(k[a + 2]) + v * Math.sin(k[b + 2]);
  }
  const scale = level / (Math.max(color.r, color.g, color.b) || 1);
  const r = Math.sqrt(scale * color.r), g = Math.sqrt(scale * color.g), b = Math.sqrt(scale * color.b);
  // The two ends of a joint carry exactly the same wave from this tip.
  // Add each vote in order to both, sampling the phase profile just once.
  accumulate(sum, offset, x, y, r, g, b);
  if (adjacent >= 0) accumulate(sum, adjacent, x, y, r, g, b);
}

function accumulate(sum, offset, x, y, r, g, b) {
  sum[offset] += r * x;
  sum[offset + 1] += r * y;
  sum[offset + 2] += g * x;
  sum[offset + 3] += g * y;
  sum[offset + 4] += b * x;
  sum[offset + 5] += b * y;
}

// Compress only after adding the signed fields.
export const exposure = power => 2 * power / (1 + power);

// The resting wire and its optical emission share a straight-alpha buffer.
// A null leaves the unlit wire intact. Pass the same hue and power on to
// the physical emitter, including the display's highlight roll-off.
export function illuminate(sum, j, out, at, grey, alpha, emission, index) {
  const r = sum[j] ** 2 + sum[j + 1] ** 2;
  const g = sum[j + 2] ** 2 + sum[j + 3] ** 2;
  const b = sum[j + 4] ** 2 + sum[j + 5] ** 2;
  const peak = Math.max(r, g, b), power = exposure(peak);
  const normal = peak || 1;
  if (emission) {
    emission[index] = r / normal;
    emission[index + 1] = g / normal;
    emission[index + 2] = b / normal;
    emission[index + 3] = power;
  }
  const coverage = peak / (0.38 + peak);
  const paper = (1 - coverage) * alpha, opacity = paper + coverage;
  const white = 0.48 * Math.max(0, power - 1);
  const base = (grey * paper + white * coverage) / opacity;
  const gain = (1 - white) * Math.min(1, power) * coverage / (normal * opacity);
  out[at] = base + gain * r;
  out[at + 1] = base + gain * g;
  out[at + 2] = base + gain * b;
  out[at + 3] = opacity;
}

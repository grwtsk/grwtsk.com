// Map the terminal votes to the same complex amplitudes as their bridges.
// Keep cancellations in the result instead of normalizing its magnitude.
export function budField(votes) {
  let sum, weight = 0;
  for (const { field, weight: w = 1 } of votes) {
    if (!field || !(w > 0)) continue;
    sum ??= new Float64Array(field.length);
    for (let i = 0; i < field.length; i++) sum[i] += w * field[i];
    weight += w;
  }
  if (sum) for (let i = 0; i < sum.length; i++) sum[i] /= weight;
  return sum;
}

// RGB is linear power. Take its square root before superposing waves.
// Interpolate real and imaginary components, so even a phase wrap is smooth.
export function addWave(sum, offset, field, distance, color, level) {
  if (!level) return;
  const at = 4 * distance, i = Math.min(3, Math.floor(at)), t = at - i;
  const x = field[2 * i] * (1 - t) + field[2 * i + 2] * t;
  const y = field[2 * i + 1] * (1 - t) + field[2 * i + 3] * t;
  const scale = level / (Math.max(color.r, color.g, color.b) || 1);
  const r = Math.sqrt(scale * color.r), g = Math.sqrt(scale * color.g), b = Math.sqrt(scale * color.b);
  sum[offset] += r * x;
  sum[offset + 1] += r * y;
  sum[offset + 2] += g * x;
  sum[offset + 3] += g * y;
  sum[offset + 4] += b * x;
  sum[offset + 5] += b * y;
}

// Incoherent power is one. Compress only after adding the signed fields.
export const exposure = power => 2 * power / (1 + power);

// The resting wire and its optical emission share a straight-alpha buffer.
// A null leaves the unlit wire intact. Pass the same hue and power on to
// the physical emitter, before the display's highlight roll-off.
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

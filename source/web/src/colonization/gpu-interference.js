// Shared by the pair and receiver passes. The host packs the two 97 × 97
// complex charts from light-volume.js and splits each lamp's RGB wave
// into real and imaginary vectors.
export const interference = /* wgsl */ `
// Four-point Lagrange weights relative to the first sample of a row.
fn overlapWeights(x: f32) -> vec4f {
  let a = x - 1.0;
  let b = x - 2.0;
  let c = x - 3.0;
  return vec4f(-a * b * c / 6.0, x * b * c / 2.0, -x * a * c / 2.0, x * a * b / 6.0);
}

fn overlapRow(i: u32, w: vec4f) -> vec2f {
  return w.x * lut[i] + w.y * lut[i + 1u] + w.z * lut[i + 2u] + w.w * lut[i + 3u];
}

// The smaller support is a. The first chart covers full containment,
// the second covers the interval from internal to external tangency.
fn crossTerm(a: Lamp, b: Lamp, d: f32) -> vec3f {
  let gap = b.radius - a.radius;
  var chart = 0u;
  var t = 0.0;
  if (d > gap) {
    chart = 97u;
    t = (d - gap) / (2.0 * a.radius);
  } else if (gap > 0.0) {
    t = d / gap;
  }
  // Slide the entire stencil at the boundaries, retaining four samples.
  let q = 96.0 * clamp(vec2f(a.radius / b.radius, t), vec2f(0.0), vec2f(1.0));
  let base = clamp(floor(q) - vec2f(1.0), vec2f(0.0), vec2f(93.0));
  let u = overlapWeights(q.x - base.x);
  let v = overlapWeights(q.y - base.y);
  let i = (chart + u32(base.x)) * 97u + u32(base.y);
  let integral = u.x * overlapRow(i, v) + u.y * overlapRow(i + 97u, v)
               + u.z * overlapRow(i + 194u, v) + u.w * overlapRow(i + 291u, v);
  let overlap = integral * (a.radius * a.radius * a.radius);
  // Twice the real part of a * conjugate(b) * overlap. Preserve the sign
  // until all three channels have accumulated every contributing pair.
  let re = a.re * b.re + a.im * b.im;
  let im = a.im * b.re - a.re * b.im;
  return 2.0 * (re * overlap.x - im * overlap.y);
}

// q is squared distance divided by squared support radius.
fn directWave(q: f32) -> vec2f {
  if (q >= 1.0) { return vec2f(0.0); }
  let gain = (1.0 - q * q) / sqrt(1.0 + (97.0 / 32.0) * q);
  let phase = 2.0 * sqrt(q);
  return gain * vec2f(cos(phase), sin(phase));
}
`;

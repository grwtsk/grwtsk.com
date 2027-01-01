// Preserve the six-channel coherent sum in double precision. Once it is
// detected, each end needs only the three intensities for the vertex
// shader. Negative alpha tags distinguish these inputs from painted RGBA.
export const propagated = -1, reflected = -2;

// Emitting limbs already have a full incident wave at both endpoints.
// Only gather light for the remaining wires, in their original order.
// The WebGL pass applies the Lambert factor and combines it with the ink.
export function wireReceivers(capacity) {
  const xyz = new Float32Array(6 * capacity), light = new Float32Array(xyz.length);
  const indices = new Uint32Array(capacity);
  const points = {
    drawRange: { start: 0, count: 0 },
    attributes: { position: { array: xyz, count: 2 * capacity }, radiance: { array: light } },
  };
  return (edges, lit, receive) => {
    const { position, color } = edges.attributes;
    let n = 0;
    for (let i = 0; i < edges.drawRange.count / 2; i++) {
      if (lit.has(i)) continue;
      for (let c = 0; c < 6; c++) xyz[6 * n + c] = position.array[6 * i + c];
      indices[n++] = i;
    }
    if (!n) return;
    points.drawRange.count = 2 * n;
    receive(points);
    for (let i = 0; i < n; i++) {
      const j = 6 * i, k = 8 * indices[i];
      for (let c = 0; c < 3; c++) {
        color.array[k + c] = light[j + c];
        color.array[k + 4 + c] = light[j + 3 + c];
      }
      color.array[k + 3] = color.array[k + 7] = reflected;
    }
  };
}

// Interpolate after evaluating the two endpoint colors, just as on
// Canvas. Only wire color uses this mask. Picking, bud contacts, phase
// history and emission all retain their original double-precision tests.
export const wireShading = `
  uniform vec4 aperture;
  #ifndef BRIDGE
    attribute vec4 baseInk;
    vec4 waveInk(vec3 power) {
      float peak = max(power.r, max(power.g, power.b));
      if (peak == 0.0) return baseInk;
      float exposure = 2.0 * peak / (1.0 + peak);
      float coverage = peak / (0.38 + peak);
      float paper = (1.0 - coverage) * baseInk.a;
      float opacity = paper + coverage;
      float white = 0.48 * max(0.0, exposure - 1.0);
      float base = (baseInk.r * paper + white * coverage) / opacity;
      float denominator = peak * opacity;
      float gain = denominator > 0.0
        ? (1.0 - white) * min(1.0, exposure) * coverage / denominator : 0.0;
      return vec4(base + gain * power, opacity);
    }
  #endif
  vec4 endpointInk(vec4 signal, vec3 p) {
    #ifndef BRIDGE
      if (signal.a == ${reflected}.0) {
        vec3 bounce = signal.rgb * ${1 / (4 * Math.PI)};
        float peak = max(bounce.r, max(bounce.g, bounce.b));
        return (baseInk + vec4(bounce, peak)) / (1.0 + peak);
      }
      if (signal.a == ${propagated}.0) signal = waveInk(signal.rgb);
    #endif
    if (signal.a == 0.0 || all(equal(signal.rr, signal.gb))) return signal;
    vec3 tangent = vec3(0.0);
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(apparent(p, tangent), 1.0);
    vec2 radial = clip.xy * aperture.xy;
    if (aperture.z <= 0.0 || clip.w <= 0.0 || abs(clip.z) > clip.w ||
        dot(radial, radial) > aperture.z * clip.w * clip.w) {
      signal.rgb = vec3(dot(signal.rgb, vec3(0.2126, 0.7152, 0.0722)));
    }
    return signal;
  }
`;

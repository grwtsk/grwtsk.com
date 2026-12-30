import { Data3DTexture, FloatType, RGBAFormat } from 'three';

// Use the same trilinear reconstruction as CPU contact and picking.
// Explicit texel fetches also work on devices without float filtering.
// Push the curve tangent through the derivative of the displacement
// so wire extrusion remains perpendicular after deflection.
export const lensVertex = `
  uniform highp sampler3D lensMap;
  uniform float lensScale;
  vec3 apparent(vec3 p, inout vec3 tangent) {
    if (lensScale == 0.0) return p;
    float n = float(textureSize(lensMap, 0).x - 1);
    vec3 q = n * clamp(p * lensScale + 0.5, 0.0, 1.0);
    ivec3 i = ivec3(min(floor(q), vec3(n - 1.0)));
    vec3 t = q - vec3(i);
    vec3 a = texelFetch(lensMap, i, 0).xyz;
    vec3 b = texelFetch(lensMap, i + ivec3(1,0,0), 0).xyz;
    vec3 c = texelFetch(lensMap, i + ivec3(0,1,0), 0).xyz;
    vec3 d = texelFetch(lensMap, i + ivec3(1,1,0), 0).xyz;
    vec3 e = texelFetch(lensMap, i + ivec3(0,0,1), 0).xyz;
    vec3 f = texelFetch(lensMap, i + ivec3(1,0,1), 0).xyz;
    vec3 g = texelFetch(lensMap, i + ivec3(0,1,1), 0).xyz;
    vec3 h = texelFetch(lensMap, i + ivec3(1,1,1), 0).xyz;
    vec3 u = mix(a, b, t.x), v = mix(c, d, t.x);
    vec3 w = mix(e, f, t.x), r = mix(g, h, t.x);
    vec3 low = mix(u, v, t.y), high = mix(w, r, t.y);
    vec3 dx = mix(mix(b-a, d-c, t.y), mix(f-e, h-g, t.y), t.z);
    vec3 dy = mix(v-u, r-w, t.z);
    vec3 inside = 1.0 - step(vec3(0.5), abs(p * lensScale));
    tangent += n * lensScale * (mat3(dx, dy, high-low) * (inside * tangent));
    return p + mix(low, high, t.z);
  }
`;

export function lensMaterial() {
  const uniforms = { lensMap: { value: null }, lensScale: { value: 0 } };
  let texture;
  function update(lens) {
    uniforms.lensScale.value = lens ? 1 / lens.width : 0;
    if (!lens) return;
    const { data, side } = lens;
    if (texture?.image.data !== data) {
      texture?.dispose();
      texture = new Data3DTexture(data, side, side, side);
      texture.format = RGBAFormat;
      texture.type = FloatType;
      uniforms.lensMap.value = texture;
    }
    texture.needsUpdate = true;
  }
  return { uniforms, update, dispose() { texture?.dispose(); } };
}

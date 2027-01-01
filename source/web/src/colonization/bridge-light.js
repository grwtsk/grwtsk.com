import { Data3DTexture, FloatType, LinearFilter, Vector4 } from 'three';

// Reconstruct the cubic B-spline at the actual point on the bridge before
// lensing. Grouping the four positive weights on each axis into two pairs
// lets eight trilinear reads evaluate the same 4 x 4 x 4 stencil as Canvas.
export const bridgeVertex = `
  uniform highp sampler3D lightGrid;
  uniform vec4 lattice;
  uniform float interior;
  vec4 bridgeLight(vec3 p) {
    vec3 q = p * lattice.w - lattice.xyz;
    vec3 t = fract(q), u = 1.0 - t;
    vec3 w0 = u * u * u / 6.0;
    vec3 w1 = (4.0 + t * t * (3.0 * t - 6.0)) / 6.0;
    vec3 w3 = t * t * t / 6.0;
    vec3 lo = w0 + w1, hi = 1.0 - lo;
    vec3 size = vec3(textureSize(lightGrid, 0));
    vec3 a = (floor(q) - 0.5 + w1 / lo) / size;
    vec3 b = (floor(q) + 1.5 + w3 / hi) / size;
    vec3 front = mix(
      mix(texture(lightGrid, a).rgb, texture(lightGrid, vec3(b.x, a.yz)).rgb, hi.x),
      mix(texture(lightGrid, vec3(a.x, b.y, a.z)).rgb, texture(lightGrid, vec3(b.xy, a.z)).rgb, hi.x), hi.y);
    vec3 back = mix(
      mix(texture(lightGrid, vec3(a.xy, b.z)).rgb, texture(lightGrid, vec3(b.x, a.y, b.z)).rgb, hi.x),
      mix(texture(lightGrid, vec3(a.x, b.yz)).rgb, texture(lightGrid, b).rgb, hi.x), hi.y);
    vec3 rgb = max(vec3(0.0), mix(front, back, hi.z));
    float y = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    float peak = max(max(rgb.x, rgb.y), rgb.z);
    float span = peak - min(min(rgb.x, rgb.y), rgb.z);
    if (span > 0.0) rgb = y + sqrt(peak / span) * (rgb - y);
    return vec4(sqrt((0.18 + y) / (1.0 + y)), rgb);
  }
`;

// Preserve the order of normalization and Float32 conversion on either
// thread. Padding rows here allows a single copy on the rendering thread.
export const textureExtent = n => Math.ceil(n / 8) * 8;
export function writeTexture({ grid, reference, nx, ny, nz }, data, width, height) {
  data.fill(0);
  let j = 0;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) {
    let k = 4 * width * (z * height + y);
    for (let x = 0; x < nx; x++, k += 4) {
      data[k] = grid[j++] / reference;
      data[k + 1] = grid[j++] / reference;
      data[k + 2] = grid[j++] / reference;
    }
  }
}

export function bridgeLighting(gl) {
  const limit = gl.getExtension('OES_texture_float_linear') ? gl.getParameter(gl.MAX_3D_TEXTURE_SIZE) : 0;
  const lattice = new Vector4(0, 0, 0, 0);
  const uniforms = { lightGrid: { value: null }, lattice: { value: lattice }, interior: { value: 0 } };
  let texture;
  function update(field) {
    lattice.w = 0;
    if (!limit || !field) return false;
    const { rgba, nx, ny, nz, ox, oy, oz, scale, size } = field;
    if (!size || Math.max(nx, ny, nz) > limit) return false;
    // Grow in blocks. Reuse the texture across frames as the bounds move.
    const old = texture?.image;
    if (!old || nx > old.width || ny > old.height || nz > old.depth) {
      texture?.dispose();
      const extent = (n, previous = 0) => Math.min(limit, Math.max(previous, textureExtent(n)));
      const x = extent(nx, old?.width), y = extent(ny, old?.height), z = extent(nz, old?.depth);
      texture = new Data3DTexture(new Float32Array(4 * x * y * z), x, y, z);
      texture.type = FloatType;
      texture.magFilter = texture.minFilter = LinearFilter;
      uniforms.lightGrid.value = texture;
    }
    const { data, width, height } = texture.image;
    if (!rgba) writeTexture(field, data, width, height);
    else if (width === field.width && height === field.height) {
      const used = 4 * width * height * nz;
      data.set(rgba.subarray(0, used));
      data.fill(0, used);
    } else {
      // The texture can retain a larger extent from an earlier frame.
      data.fill(0);
      for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) {
        const at = 4 * field.width * (z * field.height + y);
        data.set(rgba.subarray(at, at + 4 * nx), 4 * width * (z * height + y));
      }
    }
    lattice.set(ox, oy, oz, scale);
    uniforms.interior.value = Math.min(field.interior, 3.4e38);
    texture.needsUpdate = true;
    return true;
  }
  return { limit, uniforms, update, dispose() { texture?.dispose(); } };
}

import { NoBlending, RedFormat, ShaderMaterial, Vector2, WebGLRenderTarget } from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { zeroSphereRadius } from './circle.js';

// The zero sphere has the same physical radius used to pin the roots.
// Projected contact and defocus are independent even on the optical axis.
export function focusBounds(frame, camera, scale) {
  return {
    inner: frame.focusCircle?.radius ?? zeroSphereRadius(frame, camera, scale, 1),
    outer: frame.sphereRadius ?? zeroSphereRadius(frame, camera, scale, frame.orbitFraction),
  };
}

const smooth = t => t * t * (3 - 2 * t);
// Positions and uniforms round independently to float32. At c the two
// boundaries coincide. Give the zero surface precedence within the
// rounding error of the length calculation, including in Canvas/audio.
const rimScale = 1 - 4 * 2 ** -23;
// Signed recall redistributes the soft fraction b between its two
// limiting curves b²/.87 and 2b-b²/.87. Both are monotone and keep the
// center sharp and the whole exterior at maximum blur.
export function focusAmount(distance, { inner, outer }, memory = 0) {
  if (distance >= outer * rimScale) return 0.87;
  const b = distance <= inner ? 0.13 * smooth((distance / inner) ** 4)
    : 0.13 + 0.74 * smooth((distance - inner) / (outer - inner));
  return b - Math.max(-1, Math.min(1, memory)) * b * (1 - b / 0.87);
}

// Evaluate on physical vertices before gravitational deflection, camera
// projection or any depth override for a sounding note. Both targets use
// straight source alpha. Store display-space ink and linear blur.
export const focusFragment = `
  layout(location = 1) out vec4 focusCoverage;
  uniform float focusRadius, sphereRadius;
  varying vec3 physical;
  varying float coherenceBias;
  float blurAmount() {
    float r = length(physical);
    if (r >= sphereRadius * ${rimScale}) return .87;
    float b;
    if (r <= focusRadius) {
      float u = r / focusRadius;
      b = .13 * smoothstep(0., 1., u*u*u*u);
    } else b = .13 + .74 * smoothstep(focusRadius, sphereRadius, r);
    return b - clamp(coherenceBias, -1., 1.) * b * (1. - b / .87);
  }
  void emitFocus(vec4 ink) {
    gl_FragColor = sRGBTransferOETF(ink);
    focusCoverage = vec4(blurAmount(), 0., 0., ink.a);
  }
`;

// Build the soft image in a separate buffer. Averaging the premultiplied
// image keeps empty parts of the scene transparent and preserves brightness
// under a constant field. No readback into JS is needed.
export function webGLFocus(renderer) {
  const { domElement: canvas } = renderer;
  const gl = renderer.getContext();
  // One depth test and one traversal for both targets. R8 stores the
  // alpha-weighted blur, sharing coverage with the RGBA8 color target.
  const layers = new WebGLRenderTarget(1, 1, { count: 2 });
  layers.textures[1].format = RedFormat;
  const reduced = new WebGLRenderTarget(1, 1, { depthBuffer: false });
  const soft = new WebGLRenderTarget(1, 1, { depthBuffer: false });
  const geometry = {
    focusRadius: { value: 0 }, sphereRadius: { value: 0 }, pixelRatio: { value: 1 },
  };
  const uniforms = {
    focusImage: { value: layers.textures[0] }, focusMask: { value: layers.textures[1] },
    reducedImage: { value: reduced.texture }, reducedSize: { value: new Vector2() },
    softImage: { value: soft.texture },
  };
  const vertexShader = `
    varying vec2 coord;
    void main() {
      coord = uv;
      gl_Position = vec4(position.xy, 0., 1.);
    }`;
  const pass = fragmentShader => new FullScreenQuad(new ShaderMaterial({
    uniforms, vertexShader, fragmentShader, depthTest: false, depthWrite: false, blending: NoBlending,
  }));
  // Weight the incoming light before reduction. A sharp bud never
  // acquires the blur of another bud that happens to be nearby.
  const source = `
    uniform sampler2D focusImage, focusMask;
    float amount(ivec2 p, float coverage) {
      return coverage > 0. ? min(.87, texelFetch(focusMask, p, 0).r / coverage) : 0.;
    }`;
  // Cover every input pixel once, including odd viewport dimensions.
  const reduce = pass(`
    ${source}
    uniform vec2 reducedSize;
    void main() {
      ivec2 cell = ivec2(gl_FragCoord.xy), size = textureSize(focusImage, 0);
      ivec2 start = cell * size / ivec2(reducedSize);
      ivec2 end = (cell + 1) * size / ivec2(reducedSize);
      vec4 total = vec4(0.);
      for (int y = start.y; y < end.y; y++) {
        for (int x = start.x; x < end.x; x++) {
          ivec2 p = ivec2(x, y);
          vec4 ink = texelFetch(focusImage, p, 0);
          total += ink * amount(p, ink.a);
        }
      }
      gl_FragColor = total / float((end.x - start.x) * (end.y - start.y));
    }`);
  // Evaluate [1 4 6 4 1]/16 in both axes once per reduced texel, pairing
  // adjacent taps by bilinear sampling. One lookup per display pixel
  // then reconstructs the soft image.
  const filter = pass(`
    varying vec2 coord;
    uniform sampler2D reducedImage;
    void main() {
      vec2 stepUV = 1.2 / vec2(textureSize(reducedImage, 0));
      vec4 soft = vec4(0.);
      for (int j = -1; j <= 1; j++)
        for (int i = -1; i <= 1; i++) {
          float weight = (i == 0 ? 6. : 5.) * (j == 0 ? 6. : 5.);
          soft += weight * texture2D(reducedImage, coord + vec2(i,j) * stepUV);
        }
      gl_FragColor = soft / 256.;
    }`);
  const combine = pass(`
    varying vec2 coord;
    ${source}
    uniform sampler2D softImage;
    void main() {
      ivec2 p = ivec2(gl_FragCoord.xy);
      vec4 ink = texelFetch(focusImage, p, 0);
      gl_FragColor = ink * (1. - amount(p, ink.a)) + texture2D(softImage, coord);
    }`);
  function render(frame, scene, camera, scale) {
    const { width, height } = canvas;
    const step = Math.max(1, Math.round(4 * frame.ratio));
    const { inner, outer } = focusBounds(frame, camera, scale);
    layers.setSize(width, height);
    reduced.setSize(Math.max(1, Math.round(width / step)), Math.max(1, Math.round(height / step)));
    soft.setSize(reduced.width, reduced.height);
    uniforms.reducedSize.value.set(reduced.width, reduced.height);
    geometry.focusRadius.value = inner;
    geometry.sphereRadius.value = outer;
    geometry.pixelRatio.value = frame.ratio;
    renderer.setRenderTarget(layers);
    renderer.render(scene, camera);
    // Discard transient depth while it can still reside in tile memory.
    gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);
    // Every subsequent pass overwrites its entire target.
    const clear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(reduced);
    reduce.render(renderer);
    renderer.setRenderTarget(soft);
    filter.render(renderer);
    renderer.setRenderTarget(null);
    combine.render(renderer);
    renderer.autoClear = clear;
  }
  function dispose() {
    layers.dispose();
    reduced.dispose();
    soft.dispose();
    for (const quad of [reduce, filter, combine]) {
      quad.material.dispose();
      quad.dispose();
    }
  }
  return { geometry, render, dispose };
}

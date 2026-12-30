import { FramebufferTexture, NoBlending, ShaderMaterial, Vector2, WebGLRenderTarget } from 'three';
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
export function focusAmount(distance, { inner, outer }) {
  if (distance >= outer * rimScale) return 0.87;
  if (distance <= inner) return 0.13 * smooth((distance / inner) ** 4);
  return 0.13 + 0.74 * smooth((distance - inner) / (outer - inner));
}

// Evaluate on physical vertices before gravitational deflection, camera
// projection or any depth override for a sounding note.
export const focusFragment = `
  uniform bool focusPass;
  uniform float focusRadius, sphereRadius;
  varying vec3 physical;
  float blurAmount() {
    float r = length(physical);
    if (r >= sphereRadius * ${rimScale}) return .87;
    if (r <= focusRadius) {
      float u = r / focusRadius;
      return .13 * smoothstep(0., 1., u*u*u*u);
    }
    return .13 + .74 * smoothstep(focusRadius, sphereRadius, r);
  }
`;

// Build the soft image in a separate buffer. Averaging the premultiplied
// image keeps empty parts of the scene transparent and preserves brightness
// under a constant field. No readback into JS is needed.
export function webGLFocus(renderer) {
  const { domElement: canvas } = renderer;
  const reduced = new WebGLRenderTarget(1, 1, { depthBuffer: false });
  const geometry = {
    focusRadius: { value: 0 }, sphereRadius: { value: 0 }, focusPass: { value: false },
  };
  const uniforms = {
    focusImage: { value: null }, focusMask: { value: null },
    softImage: { value: reduced.texture }, reducedSize: { value: new Vector2() },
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
    float amount(vec4 mask) {
      return mask.a > 0. ? min(.87, mask.r / mask.a) : 0.;
    }`;
  const reduce = pass(`
    varying vec2 coord;
    ${source}
    uniform vec2 reducedSize;
    void main() {
      // Cover every input pixel once, including odd viewport dimensions.
      ivec2 cell = ivec2(gl_FragCoord.xy), size = textureSize(focusImage, 0);
      ivec2 start = cell * size / ivec2(reducedSize);
      ivec2 end = (cell + 1) * size / ivec2(reducedSize);
      vec4 total = vec4(0.);
      for (int y = start.y; y < end.y; y++) {
        for (int x = start.x; x < end.x; x++) {
          ivec2 p = ivec2(x, y);
          total += texelFetch(focusImage, p, 0) * amount(texelFetch(focusMask, p, 0));
        }
      }
      gl_FragColor = total / float((end.x - start.x) * (end.y - start.y));
    }`);
  const combine = pass(`
    varying vec2 coord;
    ${source}
    uniform sampler2D softImage;
    void main() {
      ivec2 p = ivec2(gl_FragCoord.xy);
      float blur = amount(texelFetch(focusMask, p, 0));
      vec4 sharp = texelFetch(focusImage, p, 0) * (1. - blur);
      // Separable [1 4 6 4 1]/16 with adjacent taps paired by bilinear sampling.
      vec2 stepUV = 1.2 / vec2(textureSize(softImage, 0));
      vec4 soft = vec4(0.);
      for (int j = -1; j <= 1; j++)
        for (int i = -1; i <= 1; i++) {
          float weight = (i == 0 ? 6. : 5.) * (j == 0 ? 6. : 5.);
          soft += weight * texture2D(softImage, coord + vec2(i,j) * stepUV);
        }
      gl_FragColor = sharp + soft / 256.;
    }`);
  function render(frame, scene, camera, scale) {
    const { width, height } = canvas;
    const step = Math.max(1, Math.round(4 * frame.ratio));
    const { inner, outer } = focusBounds(frame, camera, scale);
    reduced.setSize(Math.max(1, Math.round(width / step)), Math.max(1, Math.round(height / step)));
    uniforms.reducedSize.value.set(reduced.width, reduced.height);
    geometry.focusRadius.value = inner;
    geometry.sphereRadius.value = outer;
    // Reuse identical clipping, antialiasing, alpha, and depth for both
    // images. Even a foreground bud drawn with note priority records its
    // own physical distance. The mask stores (coverage * blur, coverage).
    for (const image of [uniforms.focusMask, uniforms.focusImage]) {
      if (image.value?.image.width !== width || image.value.image.height !== height) {
        image.value?.dispose();
        image.value = new FramebufferTexture(width, height);
      }
      geometry.focusPass.value = image === uniforms.focusMask;
      renderer.render(scene, camera);
      renderer.copyFramebufferToTexture(image.value);
    }
    // Both passes overwrite their entire target, including transparent pixels.
    const clear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(reduced);
    reduce.render(renderer);
    renderer.setRenderTarget(null);
    combine.render(renderer);
    renderer.autoClear = clear;
  }
  function dispose() {
    uniforms.focusImage.value?.dispose();
    uniforms.focusMask.value?.dispose();
    reduced.dispose();
    for (const quad of [reduce, combine]) {
      quad.material.dispose();
      quad.dispose();
    }
  }
  return { geometry, render, dispose };
}

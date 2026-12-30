import { FramebufferTexture, LinearFilter, NoBlending, ShaderMaterial, WebGLRenderTarget } from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { shadowRadius } from './circle.js';
import { circleRadius } from './circular-contact.js';

// Distances are measured on the final image. The small note circle and
// the much larger projected silhouette of (0) are distinct boundaries.
const maximumBlur = 0.87;
export function focusBounds(frame) {
  const { width, height, ratio, silhouette = shadowRadius(width, height) } = frame;
  return { inner: circleRadius(frame) * ratio, outer: silhouette * ratio };
}

export function focusAmount(t) {
  const u = Math.min(1, Math.max(0, t)) ** 4;
  return maximumBlur * u * u * (3 - 2 * u);
}

// Build the soft image in a separate buffer. Averaging the premultiplied
// image keeps empty parts of the scene transparent and preserves brightness
// under a constant field. No readback into JS is needed.
export function webGLFocus(renderer) {
  const { domElement: canvas } = renderer;
  const reduced = new WebGLRenderTarget(1, 1, { depthBuffer: false });
  const uniforms = {
    focusImage: { value: null }, softImage: { value: reduced.texture },
    focusRadius: { value: 0 }, sphereRadius: { value: 0 }, focusStep: { value: 0 },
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
  // Each bilinear lookup averages a 2x2 footprint. Integrate roughly
  // four CSS pixels in each dimension, also at high pixel densities.
  const reduce = pass(`
    varying vec2 coord;
    uniform sampler2D focusImage;
    uniform float focusStep;
    void main() {
      vec2 pixel = 1.0 / vec2(textureSize(focusImage, 0));
      vec4 total = vec4(0.);
      for (float y = 0.; y < focusStep; y++)
        for (float x = 0.; x < focusStep; x++)
          total += texture2D(focusImage, coord + (2. * vec2(x,y) + 1. - focusStep) * pixel);
      gl_FragColor = total / (focusStep * focusStep);
    }`);
  const combine = pass(`
    varying vec2 coord;
    uniform sampler2D focusImage, softImage;
    uniform float focusRadius, sphereRadius;
    void main() {
      vec2 size = vec2(textureSize(focusImage, 0));
      float radius = length(gl_FragCoord.xy - .5 * size);
      float t = clamp((radius - focusRadius) / (sphereRadius - focusRadius), 0., 1.);
      float amount = ${maximumBlur} * smoothstep(0., 1., t*t*t*t);
      vec4 sharp = texelFetch(focusImage, ivec2(gl_FragCoord.xy), 0);
      // Separable [1 4 6 4 1]/16 with adjacent taps paired by bilinear sampling.
      vec2 stepUV = 1.2 / vec2(textureSize(softImage, 0));
      vec4 soft = vec4(0.);
      for (int j = -1; j <= 1; j++)
        for (int i = -1; i <= 1; i++) {
          float weight = (i == 0 ? 6. : 5.) * (j == 0 ? 6. : 5.);
          soft += weight * texture2D(softImage, coord + vec2(i,j) * stepUV);
        }
      gl_FragColor = mix(sharp, soft / 256., amount);
    }`);
  function apply(frame) {
    const { width, height } = canvas;
    const step = Math.max(1, Math.round(2 * frame.ratio));
    const { inner, outer } = focusBounds(frame);
    const image = uniforms.focusImage;
    if (image.value?.image.width !== width || image.value.image.height !== height) {
      image.value?.dispose();
      image.value = new FramebufferTexture(width, height);
      image.value.minFilter = image.value.magFilter = LinearFilter;
    }
    reduced.setSize(Math.max(1, Math.round(width / (2 * step))), Math.max(1, Math.round(height / (2 * step))));
    uniforms.focusStep.value = step;
    uniforms.focusRadius.value = inner;
    uniforms.sphereRadius.value = outer;
    renderer.copyFramebufferToTexture(image.value);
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
    reduced.dispose();
    for (const quad of [reduce, combine]) {
      quad.material.dispose();
      quad.dispose();
    }
  }
  return { apply, dispose };
}

export function canvasFocus(ctx) {
  let layer, small, mask, lastInner, lastOuter;
  function apply(frame) {
    if (!ctx.drawImage) return;
    const { canvas } = ctx, { width, height, ownerDocument } = canvas;
    const { inner, outer } = focusBounds(frame);
    if (!layer || width !== layer.canvas.width || height !== layer.canvas.height ||
        lastInner !== inner || lastOuter !== outer) {
      lastInner = inner;
      lastOuter = outer;
      const create = () => ownerDocument.createElement('canvas').getContext('2d');
      layer ??= create();
      small ??= create();
      layer.canvas.width = width;
      layer.canvas.height = height;
      small.canvas.width = Math.max(1, Math.round(width / (4 * frame.ratio)));
      small.canvas.height = Math.max(1, Math.round(height / (4 * frame.ratio)));
      const x = width / 2, y = height / 2;
      mask = ctx.createRadialGradient(x, y, inner, x, y, outer);
      // Match the shader to within an 8-bit alpha step.
      for (let i = 0; i <= 64; i++) mask.addColorStop(i / 64, 'rgba(0,0,0,' + focusAmount(i / 64) + ')');
    }
    small.globalCompositeOperation = 'copy';
    small.imageSmoothingQuality = 'medium';
    small.drawImage(canvas, 0, 0, small.canvas.width, small.canvas.height);
    layer.globalCompositeOperation = 'copy';
    layer.filter = 'blur(' + 4 * frame.ratio + 'px)';
    layer.drawImage(small.canvas, 0, 0, width, height);
    layer.filter = 'none';
    layer.globalCompositeOperation = 'destination-in';
    layer.fillStyle = mask;
    layer.fillRect(0, 0, width, height);
    ctx.save();
    ctx.resetTransform();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = mask;
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(layer.canvas, 0, 0);
    ctx.restore();
  }
  function dispose() {
    for (const context of [small, layer]) if (context) context.canvas.width = context.canvas.height = 0;
  }
  return { apply, dispose };
}

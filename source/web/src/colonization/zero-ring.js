// Each density value belongs at the midpoint of its angular bin. The inner
// and outer edges share the same displacement from the projected circle.
// Only stroke width uses contrast stretching. It never enters the motion.
import { BufferAttribute, BufferGeometry, Color, Mesh, ShaderMaterial, Vector2 } from 'three';
import { shadowRadius } from './circle.js';
import { charcoal, white } from './signals.js';

const opacity = 0.7;

function profile(counts) {
  let low = Infinity, high = 0;
  for (const n of counts) {
    if (n > 0) low = Math.min(low, n);
    high = Math.max(high, n);
  }
  const vertices = new Float32Array(6 * counts.length);
  for (let i = 0; i < counts.length; i++) {
    const angle = 2 * Math.PI * (i + 0.5) / counts.length;
    const x = Math.cos(angle), y = Math.sin(angle);
    const level = low === high ? 0.5 : (counts[i] - low) / (high - low);
    const half = counts[i] ? 0.25 + 1.5 * level : 0;
    vertices.set([x, y, -half, x, y, half], 6 * i);
  }
  return vertices;
}

// Keep one strip on the GPU. A phase update only changes its rotation.
// Use the back of the depth buffer to leave all opaque buds unobscured.
export function zeroMesh(counts) {
  const geometry = new BufferGeometry(), indices = [];
  geometry.setAttribute('position', new BufferAttribute(profile(counts), 3));
  for (let j = 0; j < 2 * counts.length; j += 2) {
    const next = (j + 2) % (2 * counts.length);
    indices.push(j, j + 1, next, next, j + 1, next + 1);
  }
  geometry.setIndex(indices);
  const uniforms = {
    viewport: { value: new Vector2() }, turn: { value: new Vector2() },
    radius: { value: 0 }, ink: { value: new Color() }, alpha: { value: opacity },
  };
  const material = new ShaderMaterial({
    transparent: true, depthWrite: false, uniforms,
    vertexShader: `
      uniform vec2 viewport, turn;
      uniform float radius;
      void main() {
        vec2 axis = mat2(turn.x, turn.y, -turn.y, turn.x) * position.xy;
        gl_Position = vec4(2.0 * (radius + position.z) * axis / viewport, 1.0, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 ink;
      uniform float alpha;
      void main() {
        gl_FragColor = vec4(ink, alpha);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return {
    mesh,
    update({ width, height, dark }, phase = 0) {
      uniforms.radius.value = shadowRadius(width, height);
      uniforms.viewport.value.set(width, height);
      uniforms.turn.value.set(Math.cos(phase), Math.sin(phase));
      uniforms.ink.value.setHex(dark ? white : charcoal);
    },
    dispose() { geometry.dispose(); material.dispose(); },
  };
}

// Winding the two boundaries in opposite directions fills only the strip.
// Canvas has a downward y axis, so a positive phase rotates by -phase.
export function zeroPainter(counts) {
  const vertices = profile(counts);
  return (ctx, width, height, dark, phase = 0) => {
    const r = shadowRadius(width, height);
    ctx.save();
    ctx.translate(width / 2, height / 2);
    ctx.rotate(-phase);
    ctx.globalAlpha = opacity;
    ctx.fillStyle = dark ? '#fff' : '#1e1e1e';
    ctx.beginPath();
    for (const sign of [1, -1]) {
      let i = sign > 0 ? 3 : vertices.length - 6;
      for (let j = 0; j < counts.length; j++, i += 6 * sign) {
        const distance = r + vertices[i + 2];
        const x = distance * vertices[i], y = -distance * vertices[i + 1];
        if (!j) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    }
    ctx.fill();
    ctx.restore();
  };
}

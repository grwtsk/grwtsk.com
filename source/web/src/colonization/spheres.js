import { BufferGeometry, Mesh, PlaneGeometry, Points, ShaderMaterial, Vector2, Vector3, Vector4 } from 'three';
import { orbitDistance } from './camera.js';
import { zeroDisplayRadius } from './circle.js';
import { lensVertex } from './lens-material.js';

const opacity = 0.13;
const zeroDiameter = 4; // CSS pixels

// The red surface uses the reference orbit's perspective, independent of
// bud framing. The blue surface always matches the live contact test.
export function sphereSilhouettes({ width, height, focusCircle, zeroPixels }) {
  // A pixel-only contact test has no physical sphere to project.
  if (!(focusCircle?.radius > 0)) return;
  const focal = { x: width / 2, y: height / 2, rx: focusCircle.pixels, ry: focusCircle.pixels, angle: 0 };
  const r = zeroPixels ?? zeroDisplayRadius(width, height);
  const k = focusCircle.radius * Math.SQRT2 / orbitDistance;
  const zero = { x: focal.x, y: focal.y, rx: r, ry: r, angle: 0, k, scale: r * Math.sqrt(1 - k * k) };
  return { zero, focal };
}

// Project the transported direction onto the fixed sphere. Keep the
// tangential light deflection, but remove camera translation and zoom.
// Both the marker and the first limb use this same tangent projection.
export const zeroVertex = `
  uniform vec3 zeroView;
  vec2 zeroPosition(vec3 vertex) {
    vec3 p = mat3(modelViewMatrix) * vertex;
    return zeroView.xy * p.xy / max(length(p) - zeroView.z * p.z, 1.e-12);
  }
`;

export function projectZero(out, view, zero) {
  out.w = 0;
  out.applyMatrix4(view);
  const scale = zero.scale / Math.max(Math.hypot(out.x, out.y, out.z) - zero.k * out.z, 1e-12);
  out.set(zero.x + scale * out.x, zero.y - scale * out.y, 0, 1);
}

// Shade one tangent silhouette per sphere. Blending both sides of a
// transparent mesh would accumulate the requested opacity twice.
export function sphereLayers(scene, optics, roots) {
  const plane = new PlaneGeometry(2, 2);
  const zeroView = new Vector3();
  optics.uniforms.zeroView = { value: zeroView };
  const toClip = new Vector2();
  function surface(red, blue, order) {
    const material = new ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: {
        surfaceInk: { value: new Vector4(red, 0, blue, opacity) },
        radii: { value: new Vector2() }, toClip: { value: toClip },
      },
      vertexShader: `
        uniform vec2 radii, toClip;
        varying vec2 uvSphere;
        void main() {
          vec2 p = position.xy * (radii + 1.0);
          uvSphere = p / radii;
          gl_Position = vec4((modelMatrix * vec4(p, 0., 1.)).xy * toClip, 0., 1.);
        }`,
      fragmentShader: `
        uniform vec4 surfaceInk;
        varying vec2 uvSphere;
        void main() {
          float r = length(uvSphere);
          float coverage = clamp(0.5 + (1.0 - r) / max(fwidth(r), 1.e-7), 0., 1.);
          gl_FragColor = vec4(surfaceInk.rgb, surfaceInk.a * coverage);
        }`,
    });
    const mesh = new Mesh(plane, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    scene.add(mesh);
    return mesh;
  }
  const outer = surface(1, 0, -3), inner = surface(0, 1, -2);
  const markers = new Points(new BufferGeometry(), new ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { ...optics.uniforms, zeroDiameter: { value: zeroDiameter } },
    vertexShader: `
      ${lensVertex}
      ${zeroVertex}
      uniform float zeroDiameter;
      void main() {
        vec3 tangent = vec3(0.);
        gl_Position = vec4(zeroPosition(apparent(position, tangent)), 0., 1.);
        gl_PointSize = zeroDiameter + 1.;
      }`,
    fragmentShader: `
      uniform float zeroDiameter;
      void main() {
        float coverage = (0.5 - length(gl_PointCoord - 0.5)) * (zeroDiameter + 1.);
        gl_FragColor = vec4(1., 0., 0., clamp(coverage, 0., 1.));
      }`,
  }));
  markers.geometry.setDrawRange(0, roots);
  markers.frustumCulled = false;
  markers.renderOrder = 0.5; // Above wires, below opaque bud cores.
  scene.add(markers);

  function place(mesh, ellipse, width, height) {
    mesh.visible = !!ellipse;
    if (!ellipse) return;
    mesh.position.set(ellipse.x - width / 2, height / 2 - ellipse.y, 0);
    mesh.rotation.z = -ellipse.angle;
    mesh.material.uniforms.radii.value.set(ellipse.rx, ellipse.ry);
  }
  return {
    update(points, surfaces, width, height, ratio) {
      toClip.set(2 / width, 2 / height);
      place(outer, surfaces?.zero, width, height);
      place(inner, surfaces?.focal, width, height);
      markers.visible = !!surfaces;
      const zero = surfaces?.zero;
      if (zero) zeroView.set(2 * zero.scale / width, 2 * zero.scale / height, zero.k);
      else zeroView.set(0, 0, 0);
      // Share this frame's uploaded positions, including on worker frames.
      markers.geometry.setAttribute('position', points.attributes.position);
      markers.material.uniforms.zeroDiameter.value = zeroDiameter * ratio;
    },
    dispose() {
      plane.dispose();
      markers.geometry.dispose();
      for (const layer of [outer, inner, markers]) layer.material.dispose();
    },
  };
}

export function paintSurfaces(ctx, { zero, focal }) {
  ctx.globalAlpha = opacity;
  function fill({ x, y, rx, ry, angle }, ink) {
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, angle, 0, 2 * Math.PI);
    ctx.fill();
  }
  if (zero) fill(zero, '#ff0000');
  fill(focal, '#0000ff');
  ctx.globalAlpha = 1;
}

export function paintZeros(ctx, drawing, point, zero) {
  const { attributes, drawRange } = drawing.points;
  ctx.fillStyle = '#ff0000';
  ctx.beginPath();
  for (let i = 0; i < drawRange.start; i++) {
    drawing.projection.project(point, attributes.position.array, 3 * i, zero);
    ctx.moveTo(point.x + zeroDiameter / 2, point.y);
    ctx.arc(point.x, point.y, zeroDiameter / 2, 0, 2 * Math.PI);
  }
  ctx.fill();
}

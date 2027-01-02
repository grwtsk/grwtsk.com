import { BufferGeometry, Mesh, PlaneGeometry, Points, ShaderMaterial, Vector2, Vector4 } from 'three';
import { lensVertex } from './lens-material.js';

const opacity = 0.13;
const zeroDiameter = 4; // CSS pixels

// The zero sphere stays at world origin while the camera tracks the mass
// center. Its tangent cone cuts the image plane in an off-axis ellipse.
// The focal sphere is on axis, with the exact silhouette used for contact.
export function sphereSilhouettes(camera, width, height, focusCircle) {
  // A pixel-only contact test has no physical sphere to project.
  if (!(focusCircle?.radius > 0)) return;
  const focal = { x: width / 2, y: height / 2, rx: focusCircle.pixels, ry: focusCircle.pixels, angle: 0 };
  const m = camera.matrixWorldInverse.elements;
  const x = m[12], y = -m[13], depth = -m[14];
  const radius = focusCircle.radius * Math.SQRT2;
  if (depth <= radius || depth - radius >= camera.far) return { focal };
  const q = depth * depth - radius * radius;
  const f = camera.projectionMatrix.elements[5] * height / 2;
  const offset = f * depth / q;
  const zero = {
    x: focal.x + offset * x, y: focal.y + offset * y,
    rx: f * radius * Math.sqrt(q + x * x + y * y) / q,
    ry: f * radius / Math.sqrt(q), angle: Math.atan2(y, x),
  };
  return { zero, focal };
}

// Shade one tangent silhouette per sphere. Blending both sides of a
// transparent mesh would accumulate the requested opacity twice.
export function sphereLayers(scene, optics, roots) {
  const plane = new PlaneGeometry(2, 2);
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
      uniform float zeroDiameter;
      void main() {
        vec3 tangent = vec3(0.);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(apparent(position, tangent), 1.);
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

export function paintZeros(ctx, drawing, point) {
  const { attributes, drawRange } = drawing.points;
  ctx.fillStyle = '#ff0000';
  ctx.beginPath();
  for (let i = 0; i < drawRange.start; i++) {
    drawing.projection.project(point, attributes.position.array, 3 * i);
    if (point.w <= 0 || Math.abs(point.z) > point.w) continue;
    ctx.moveTo(point.x + zeroDiameter / 2, point.y);
    ctx.arc(point.x, point.y, zeroDiameter / 2, 0, 2 * Math.PI);
  }
  ctx.fill();
}

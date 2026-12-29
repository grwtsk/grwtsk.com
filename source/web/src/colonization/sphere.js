import { DoubleSide, Matrix4, Mesh, ShaderMaterial, SphereGeometry, Vector3 } from 'three';

// A transparent shell around (0). Its reference grid turns with the
// roots, with lighter strokes on the far side. It never writes depth.
const divisions = 24;
export function zeroSphere() {
  const material = new ShaderMaterial({
    transparent: true, side: DoubleSide, depthWrite: false,
    uniforms: { ink: { value: 0 }, pixelRatio: { value: 1 } },
    vertexShader: `
      varying vec3 axis, eye, normalView;
      void main() {
        vec4 p = modelViewMatrix * vec4(position, 1.0);
        axis = position;
        eye = -p.xyz;
        normalView = normalMatrix * normal;
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `
      uniform float ink, pixelRatio;
      varying vec3 axis, eye, normalView;
      // Periodic distance without a derivative discontinuity at the seam.
      float stroke(float coordinate) {
        float wave = sin(${divisions / 2}.0 * coordinate);
        float width = max(fwidth(wave), 0.00001);
        return 1.0 - smoothstep(0.0, 0.85 * pixelRatio, abs(wave) / width);
      }
      void main() {
        vec3 n = normalize(axis), v = normalize(normalView);
        float latitude = asin(clamp(n.y, -1.0, 1.0));
        float meridian = stroke(atan(n.z, n.x)) * smoothstep(0.01, 0.12, length(n.xz));
        float grid = max(meridian, stroke(latitude));
        float facing = max(0.0, dot(v, normalize(eye)));
        float rim = pow(1.0 - facing, 3.0);
        float shade = 0.5 + 0.5 * dot(v, normalize(vec3(0.6, -0.7, -0.35)));
        float alpha = gl_FrontFacing ? 0.018 + 0.105 * shade + 0.24 * rim + 0.32 * grid
                                    : 0.075 * grid;
        gl_FragColor = vec4(vec3(ink), alpha);
      }`,
  });
  const shell = new Mesh(new SphereGeometry(1, 128, 80), material);
  shell.renderOrder = -2;
  return {
    shell,
    update({ sphere, dark, ratio }) {
      shell.visible = !!sphere;
      if (!sphere) return;
      shell.scale.setScalar(sphere.radius);
      shell.rotation.z = sphere.phase;
      material.uniforms.ink.value = dark ? 1 : 30 / 255;
      material.uniforms.pixelRatio.value = ratio;
    },
    dispose() { shell.geometry.dispose(); material.dispose(); },
  };
}

// The Canvas fallback projects the same meridians and parallels. Keep
// the unit curves for the lifetime of the view and split by tangency.
function unitGrid() {
  const rings = [];
  function ring(sample) {
    rings.push(Array.from({ length: 193 }, (_, i) => sample(i * Math.PI / 96)));
  }
  for (let i = 0; i < divisions / 2; i++) {
    const a = i * 2 * Math.PI / divisions, x = Math.cos(a), z = Math.sin(a);
    ring(t => new Vector3(x * Math.cos(t), Math.sin(t), z * Math.cos(t)));
    if (i) ring(t => new Vector3(z * Math.cos(t), -x, z * Math.sin(t)));
  }
  return rings;
}

export function projectedSphere() {
  const grid = unitGrid(), view = new Matrix4(), point = new Vector3();
  return (ctx, { width, height, dark, sphere }, camera, scale) => {
    const { radius, phase } = sphere;
    const distance = camera.position.length();
    const r = distance * scale * radius / Math.sqrt(distance ** 2 - radius ** 2);
    const cx = width / 2, cy = height / 2;
    const ink = dark ? '#fff' : '#1e1e1e';
    const rgba = a => dark ? `rgba(255,255,255,${a})` : `rgba(30,30,30,${a})`;
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.ellipse(cx, cy, r, r, 0, 0, Math.PI * 2);
    const wash = ctx.createRadialGradient(cx - 0.33 * r, cy - 0.38 * r, 0, cx, cy, r);
    wash.addColorStop(0, rgba(0.02));
    wash.addColorStop(0.83, rgba(0.085));
    wash.addColorStop(0.97, rgba(0.15));
    wash.addColorStop(1, rgba(0.31));
    ctx.fillStyle = wash;
    ctx.fill();
    view.makeRotationZ(phase).premultiply(camera.matrixWorldInverse);
    const near = new Path2D(), far = new Path2D();
    for (const ring of grid) {
      let px, py, prior;
      for (const unit of ring) {
        point.copy(unit).multiplyScalar(radius).applyMatrix4(view);
        const factor = -scale * distance / point.z;
        const x = cx + point.x * factor, y = cy - point.y * factor;
        const path = point.z + distance > radius ** 2 / distance ? near : far;
        if (prior) {
          if (prior !== path) path.moveTo(px, py);
          path.lineTo(x, y);
        } else path.moveTo(x, y);
        px = x; py = y; prior = path;
      }
    }
    ctx.strokeStyle = ink;
    ctx.lineWidth = 0.8;
    ctx.globalAlpha = 0.075;
    ctx.stroke(far);
    ctx.globalAlpha = 0.32;
    ctx.stroke(near);
    ctx.restore();
  };
}

import {
  AdditiveBlending, BufferAttribute, Color, DynamicDrawUsage, Group, InstancedBufferGeometry,
  InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, NormalBlending, PointLight,
  ShaderMaterial, Vector2, Vector4,
} from 'three';
import { lightCore } from './light-scale.js';

// Distances are in the tree's world coordinates. At 0.02 from a unit
// bud, the unoccluded irradiance before the smooth cutoff is 0.5.
const range = 0.1, budIntensity = 0.0002, bridgeIntensity = 0.00005;

// The line and point materials are custom shaders. Evaluate each actual
// PointLight at nearby bud positions in linear RGB, without specializing
// a shader for every possible number of moving lights. Each receiver is
// indexed once in a cell as wide as the cutoff.
function receivers() {
  const cells = new Map();
  let next;
  const cell = (x, y, z) => (x * 4096 + y) * 4096 + z;
  const index = n => Math.floor(n / range);
  return function illuminate(points, lamps, count) {
    const { position, radiance } = points.attributes;
    const { start, count: visible } = points.drawRange;
    const rgb = radiance.array, xyz = position.array;
    rgb.fill(0);
    radiance.needsUpdate = true;
    if (!count) return;
    cells.clear();
    if (!next || next.length < position.count) next = new Int32Array(position.count);
    for (let i = start; i < start + visible; i++) {
      const j = 3 * i;
      const key = cell(index(xyz[j]), index(xyz[j + 1]), index(xyz[j + 2]));
      next[i] = cells.get(key) ?? -1;
      cells.set(key, i);
    }
    for (let i = 0; i < count; i++) {
      const { position: p, color, intensity, distance, userData } = lamps[i];
      const x = index(p.x), y = index(p.y), z = index(p.z);
      const limit = distance * distance;
      for (let a = x - 1; a <= x + 1; a++)
        for (let b = y - 1; b <= y + 1; b++)
          for (let c = z - 1; c <= z + 1; c++) {
            for (let k = cells.get(cell(a, b, c)) ?? -1; k >= 0; k = next[k]) {
              if (k === userData.slot) continue;
              const j = 3 * k;
              const d2 = (xyz[j] - p.x) ** 2 + (xyz[j + 1] - p.y) ** 2 + (xyz[j + 2] - p.z) ** 2;
              if (d2 >= limit) continue;
              // Three.js point light decay 2, limited at the luminous core.
              const energy = intensity * (1 - (d2 / limit) ** 2) ** 2 / Math.max(d2, lightCore * lightCore);
              rgb[j] += color.r * energy;
              rgb[j + 1] += color.g * energy;
              rgb[j + 2] += color.b * energy;
            }
          }
    }
  };
}

function glints() {
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(
    new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.instanceCount = 0;
  return geometry;
}

// A light itself has no visible surface in Three.js. Draw a soft core and
// its halo in a single instanced pass, without enlarging any hit target.
function glowMaterial() {
  return new ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false, toneMapped: false,
    uniforms: { viewportCss: { value: new Vector2() }, glint: { value: 0 } },
    vertexShader: `
      uniform vec2 viewportCss;
      attribute vec4 centerRadius, emission;
      varying vec2 uvGlow;
      varying vec4 tint;
      void main() {
        vec4 clip = projectionMatrix * modelViewMatrix * vec4(centerRadius.xyz, 1.0);
        clip.xy += position.xy * (2.0 * centerRadius.w) * clip.w / viewportCss;
        gl_Position = clip;
        uvGlow = position.xy;
        tint = emission;
      }`,
    fragmentShader: `
      uniform float glint;
      varying vec2 uvGlow;
      varying vec4 tint;
      void main() {
        float d = dot(uvGlow, uvGlow);
        if (d >= 1.0) discard;
        float peak = exp(-145.0 * d);
        float light = 0.23 * exp(-5.0 * d) + 0.5 * exp(-26.0 * d) + 0.6 * peak;
        vec3 hue = mix(tint.rgb, vec3(1.0), glint * peak);
        gl_FragColor = vec4(hue, min(1.0, tint.a * light));
        #include <colorspace_fragment>
      }`,
  });
}

export function pointLights() {
  const group = new Group(), lamps = [], illuminate = receivers();
  const glow = new Mesh(glints(), glowMaterial());
  glow.frustumCulled = false;
  glow.renderOrder = 1;
  glow.visible = false;
  group.add(glow);
  let data, count = 0;

  function source(power, slot) {
    if (count === lamps.length) {
      const lamp = new PointLight(0xffffff, 0, range, 2);
      lamps.push(lamp);
      group.add(lamp);
    }
    const lamp = lamps[count++];
    lamp.visible = true;
    lamp.userData.slot = slot;
    lamp.intensity = power * (slot < 0 ? bridgeIntensity : budIntensity);
    return lamp;
  }

  function update({ light, points, links }, dark, width, height) {
    const previous = count;
    count = 0;
    const { start, count: visible } = points.drawRange;
    for (const { slot, color, power } of light.lights.values()) {
      if (!(power > 0) || slot < start || slot >= start + visible) continue;
      const lamp = source(power, slot);
      lamp.position.fromBufferAttribute(points.attributes.position, slot);
      lamp.color.copy(color);
    }
    // Each bridge supplies its own peaks packed as [t, r, g, b, power].
    // Re-evaluate the world-space cubic as its handles move.
    if (links?.emission) {
      const { positions, handles, emission } = links;
      for (let i = 0; i < links.quads.instanceCount; i++) {
        const peaks = emission[i];
        if (!peaks) continue;
        for (let j = 0; j < peaks.length; j += 5) {
          const t = peaks[j], power = peaks[j + 4];
          if (!(power > 0 && t > 0 && t < 1)) continue;
          const lamp = source(power, -1);
          lamp.color.fromArray(peaks, j + 1);
          const u = 1 - t;
          for (let axis = 0; axis < 3; axis++) {
            const m = 6 * i + axis;
            lamp.position.setComponent(axis, u ** 3 * positions[m] + 3 * u * u * t * handles[m] +
              3 * u * t * t * handles[m + 3] + t ** 3 * positions[m + 3]);
          }
        }
      }
    }
    for (let i = count; i < previous; i++) {
      lamps[i].visible = false;
      lamps[i].intensity = 0;
    }
    if (count || previous) illuminate(points, lamps, count);
    glow.visible = count > 0;
    if (!count) return;
    if (!data || count > data.count) {
      if (data) {
        glow.geometry.dispose();
        glow.geometry = glints();
      }
      const size = Math.max(count, 2 * (data?.count ?? 4));
      data = new InstancedInterleavedBuffer(new Float32Array(8 * size), 8).setUsage(DynamicDrawUsage);
      glow.geometry.setAttribute('centerRadius', new InterleavedBufferAttribute(data, 4, 0));
      glow.geometry.setAttribute('emission', new InterleavedBufferAttribute(data, 4, 4));
    }
    glow.material.uniforms.viewportCss.value.set(width, height);
    glow.material.uniforms.glint.value = dark ? 0.8 : 0.35;
    glow.material.blending = dark ? AdditiveBlending : NormalBlending;
    glow.geometry.instanceCount = count;
    for (let i = 0; i < count; i++) {
      const lamp = lamps[i], j = 8 * i, bridge = lamp.userData.slot < 0;
      const power = lamp.intensity / (bridge ? bridgeIntensity : budIntensity);
      lamp.position.toArray(data.array, j);
      data.array[j + 3] = (bridge ? 8 : 19) * (0.7 + 0.3 * Math.sqrt(power));
      lamp.color.toArray(data.array, j + 4);
      data.array[j + 7] = power * (dark ? 0.8 : 0.65);
    }
    data.clearUpdateRanges();
    data.addUpdateRange(0, count * 8);
    data.needsUpdate = true;
  }

  const projected = new Vector4(), color = new Color();
  function paint(ctx, project, width, height, dark) {
    if (!count || !ctx.createRadialGradient) return;
    const array = data.array;
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over';
    for (let i = 0; i < 8 * count; i += 8) {
      project(projected, array, i);
      const { x, y, z, w } = projected, radius = array[i + 3];
      if (w <= 0 || Math.abs(z) > w || x + radius < 0 || y + radius < 0 ||
          x - radius > width || y - radius > height) continue;
      const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
      for (const t of [0, 0.04, 0.08, 0.13, 0.18, 0.27, 0.4, 0.55, 0.75, 1]) {
        const d = t * t, peak = Math.exp(-145 * d);
        const light = 0.23 * Math.exp(-5 * d) + 0.5 * Math.exp(-26 * d) + 0.6 * peak;
        const alpha = t === 1 ? 0 : Math.min(1, array[i + 7] * light);
        const mix = glow.material.uniforms.glint.value * peak;
        color.fromArray(array, i + 4).multiplyScalar(1 - mix).addScalar(mix);
        gradient.addColorStop(t, '#' + color.getHexString() + Math.round(255 * alpha).toString(16).padStart(2, '0'));
      }
      ctx.fillStyle = gradient;
      ctx.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
    }
    ctx.restore();
  }

  function dispose() {
    for (const lamp of lamps) lamp.dispose();
    glow.geometry.dispose();
    glow.material.dispose();
    group.clear();
    group.removeFromParent();
    lamps.length = count = 0;
  }
  return { group, update, paint, dispose };
}

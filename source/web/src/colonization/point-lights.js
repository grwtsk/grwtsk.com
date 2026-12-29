import {
  BufferAttribute, Color, DynamicDrawUsage, Group, InstancedBufferGeometry,
  InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, PointLight,
  ShaderMaterial, Vector2, Vector4,
} from 'three';

// A raised cosine is finite at the source, half as bright at its measured
// radius, and reaches zero with zero slope at twice that radius.
const falloff = t => 0.5 * (1 + Math.cos(Math.PI * t));

// Custom shaders tone map accumulated linear radiance. Bin the current
// visible receivers in a grid with roughly one cell per position. Each
// light visits only cells intersecting its own box, regardless of radius.
function receivers() {
  let heads, next;
  return function illuminate(points, lamps, count, buds) {
    const { position, radiance } = points.attributes;
    const { start, count: visible } = points.drawRange;
    const rgb = radiance.array, xyz = position.array;
    rgb.fill(0);
    radiance.needsUpdate = true;
    if (!count || !visible) return;
    const side = Math.ceil(Math.cbrt(visible)), size = side ** 3;
    if (!heads || heads.length < size) heads = new Int32Array(size);
    if (!next || next.length < position.count) next = new Int32Array(position.count);
    heads.fill(-1, 0, size);
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let j = start * 3; j < (start + visible) * 3; j += 3) {
      x0 = Math.min(x0, xyz[j]);
      y0 = Math.min(y0, xyz[j + 1]);
      z0 = Math.min(z0, xyz[j + 2]);
      x1 = Math.max(x1, xyz[j]);
      y1 = Math.max(y1, xyz[j + 1]);
      z1 = Math.max(z1, xyz[j + 2]);
    }
    const extent = Math.max(x1 - x0, y1 - y0, z1 - z0);
    const scale = extent ? side / extent : 0;
    const index = d => Math.min(side - 1, Math.max(0, Math.floor(d * scale)));
    for (let i = start; i < start + visible; i++) {
      const j = 3 * i;
      const key = (index(xyz[j] - x0) * side + index(xyz[j + 1] - y0)) * side + index(xyz[j + 2] - z0);
      next[i] = heads[key];
      heads[key] = i;
    }
    for (let i = 0; i < count; i++) {
      const { position: p, color, intensity, distance, userData } = lamps[i];
      const x = p.x - x0, y = p.y - y0, z = p.z - z0;
      const a1 = index(x + distance), b1 = index(y + distance), c1 = index(z + distance);
      const a0 = index(x - distance), b0 = index(y - distance), c0 = index(z - distance);
      const limit = distance * distance, peak = 4 * intensity / limit;
      for (let a = a0; a <= a1; a++)
        for (let b = b0; b <= b1; b++)
          for (let c = c0; c <= c1; c++) {
            for (let k = heads[(a * side + b) * side + c]; k >= 0; k = next[k]) {
              if (buds && k === userData.slot) continue;
              const j = 3 * k;
              const d2 = (xyz[j] - p.x) ** 2 + (xyz[j + 1] - p.y) ** 2 + (xyz[j + 2] - p.z) ** 2;
              if (d2 >= limit) continue;
              const energy = peak * falloff(Math.sqrt(d2 / limit));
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
    uniforms: { viewportCss: { value: new Vector2() } },
    vertexShader: `
      uniform vec2 viewportCss;
      attribute vec4 centerRadius, emission;
      varying vec2 uvGlow;
      varying vec4 tint;
      void main() {
        vec4 clip = projectionMatrix * modelViewMatrix * vec4(centerRadius.xyz, 1.0);
        // The perspective divide applies the same 1 / clip.w as Canvas.
        clip.xy += position.xy * (2.0 * centerRadius.w) / viewportCss;
        gl_Position = clip;
        uvGlow = position.xy;
        tint = emission;
      }`,
    fragmentShader: `
      varying vec2 uvGlow;
      varying vec4 tint;
      void main() {
        float d = length(uvGlow);
        if (d >= 1.0) discard;
        float light = 0.5 * (1.0 + cos(3.141592653589793 * d));
        gl_FragColor = vec4(tint.rgb, tint.a * light);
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
  // Wire positions have a separate index space and can receive light
  // even where they coincide with a bud.
  const receive = points => illuminate(points, lamps, count, false);

  function source(power, radius, slot) {
    if (count === lamps.length) {
      const lamp = new PointLight();
      lamps.push(lamp);
      group.add(lamp);
    }
    const lamp = lamps[count++];
    lamp.visible = true;
    lamp.userData.slot = slot;
    lamp.distance = 2 * radius;
    lamp.intensity = power * radius * radius;
    return lamp;
  }

  function update(drawing, _dark, width, height, camera) {
    const { light, points, links } = drawing;
    const previous = count;
    count = 0;
    const { start, count: visible } = points.drawRange;
    for (let slot = start; slot < start + visible; slot++) {
      const emitter = light.emitters[slot];
      if (!emitter || !(emitter.power > 0 && emitter.radius > 0)) continue;
      const lamp = source(emitter.power, emitter.radius, slot);
      lamp.position.fromBufferAttribute(points.attributes.position, slot);
      lamp.color.copy(emitter.color);
    }
    // Each bridge supplies its own peaks packed as [t, r, g, b, power, radius].
    // Re-evaluate the world-space cubic as its handles move.
    if (links?.emission) {
      const { positions, handles, emission } = links;
      for (let i = 0; i < links.quads.instanceCount; i++) {
        const peaks = emission[i];
        if (!peaks) continue;
        for (let j = 0; j < peaks.length; j += 6) {
          const t = peaks[j], power = peaks[j + 4], radius = peaks[j + 5];
          if (!(power > 0 && radius > 0 && t > 0 && t < 1)) continue;
          const lamp = source(power, radius, -1);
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
    if (count || previous) {
      illuminate(points, lamps, count, true);
      drawing.illuminate?.(receive);
    }
    glow.visible = count > 0;
    if (!count) {
      glow.geometry.instanceCount = 0;
      return;
    }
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
    // CSS pixels per world unit before the perspective divide. Apply
    // bounded opacity with source-over so overlapping halos retain color.
    const scale = camera.projectionMatrix.elements[5] * height / 2;
    glow.geometry.instanceCount = count;
    for (let i = 0; i < count; i++) {
      const lamp = lamps[i], j = 8 * i;
      const power = 4 * lamp.intensity / (lamp.distance * lamp.distance);
      lamp.position.toArray(data.array, j);
      data.array[j + 3] = lamp.distance * scale;
      lamp.color.toArray(data.array, j + 4);
      // Composite the steady halos by field magnitude to retain faint
      // sources on an 8-bit display. Receivers still see linear power.
      const visual = lamp.userData.slot < 0 ? power : Math.sqrt(power);
      data.array[j + 7] = visual / (1 + visual);
    }
    data.clearUpdateRanges();
    data.addUpdateRange(0, count * 8);
    data.needsUpdate = true;
  }

  const projected = new Vector4(), color = new Color();
  // Linear interpolation of the cosine has error <= π²/(16 n²).
  // Use enough intervals for 8-bit alpha and keep its midpoint exact.
  const intervals = 2 * Math.ceil(Math.PI * Math.sqrt(255) / 8);
  const profile = Array.from({ length: intervals + 1 }, (_, i) =>
    Math.round(255 * falloff(i / intervals)).toString(16).padStart(2, '0'));
  function paint(ctx, project, width, height) {
    if (!count || !ctx.createRadialGradient) return;
    const array = data.array;
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    for (let i = 0; i < 8 * count; i += 8) {
      project(projected, array, i);
      const { x, y, z, w } = projected, radius = array[i + 3] / w;
      if (w <= 0 || Math.abs(z) > w || x + radius < 0 || y + radius < 0 ||
          x - radius > width || y - radius > height) continue;
      const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
      const hex = '#' + color.fromArray(array, i + 4).getHexString();
      for (let j = 0; j <= intervals; j++) gradient.addColorStop(j / intervals, hex + profile[j]);
      // Retain faint powers at full precision instead of rounding them
      // a second time when packing each gradient stop.
      ctx.globalAlpha = array[i + 7];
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

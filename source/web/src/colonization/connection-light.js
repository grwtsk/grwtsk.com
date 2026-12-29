import { addWave, budField, exposure, illuminate } from './interference.js';

// One front per bud, measured in seconds on the animation clock. For a
// crossing shorter than the travel time, only the part reached fades out.
export function front(light, distance) {
  if (!light) return 0;
  const t = Math.min(1, Math.max(0, 4 * light.progress - 3 * distance));
  return light.level * t * t * (3 - 2 * t);
}

export function connectionLight({ nodes, roots, votes }, indices, rgba) {
  const lights = new Map();
  const lit = new Set();
  const fields = indices.map(i => i < roots ? undefined : budField(votes[i]));
  const coherent = fields.some(Boolean);
  const waves = coherent && new Float64Array(12 * (nodes.length - roots));
  const rest = new Float32Array(rgba.length), sums = new Float32Array(rgba.length);
  // Use the resting path so fluid motion cannot make a front run backwards.
  const length = new Float64Array(nodes.length);
  for (let i = roots; i < nodes.length; i++) {
    const { parent, position: [x, y, z] } = nodes[i];
    const [u, v, w] = nodes[parent].position;
    length[i] = length[parent] + (Math.hypot(x - u, y - v, z - w) || Number.EPSILON);
  }

  // The steady sources are independent of both the playable aperture
  // and the transient fronts. Each field spans the bud's root path.
  // Spread each bud's coherent power over its own luminous area.
  // One mean density sets exposure for the whole tree, even during
  // growth. A broad halo cannot gain energy just by covering more area.
  let totalDensity = 0, sources = 0;
  const emitters = fields.map((field, slot) => {
    if (!field?.bandwidth) return;
    const [x, y] = field.source;
    // Preserve the sign of the weighted sum independently of hue and power.
    const magnitude = Math.hypot(x, y);
    const phase = magnitude ? [x / magnitude, y / magnitude] : [0, 0];
    const radius = length[indices[slot]] / field.bandwidth;
    const density = (x * x + y * y) / (radius * radius);
    totalDensity += density;
    sources++;
    return { radius, density, phase, origin: nodes[indices[slot]].position };
  });
  let restingVolume = 0;
  for (const emitter of emitters) {
    if (!emitter) continue;
    emitter.steady = emitter.power = totalDensity ? emitter.density * sources / totalDensity : 0;
    restingVolume += emitter.steady * (2 * emitter.radius) ** 3;
  }

  function add(index, light, distance, level) {
    const { color, field } = light;
    if (field) {
      addWave(waves, index * 1.5, field, distance, color, level);
      return;
    }
    sums[index] += level * color.r;
    sums[index + 1] += level * color.g;
    sums[index + 2] += level * color.b;
    sums[index + 3] += level;
  }

  function paint() {
    for (const limb of lit) {
      rgba.set(rest.subarray(8 * limb, 8 * limb + 8), 8 * limb);
      sums.fill(0, 8 * limb, 8 * limb + 8);
      if (waves) waves.fill(0, 12 * limb, 12 * limb + 12);
    }
    lit.clear();
    for (const [tip, light] of lights) {
      let near = front(light, 0), distance = 0;
      for (let i = tip; i >= roots && near; i = nodes[i].parent) {
        const j = i - roots;
        const next = 1 - length[nodes[i].parent] / length[tip];
        const far = front(light, next);
        lit.add(j);
        add(8 * j, light, next, far);
        add(8 * j + 4, light, distance, near);
        distance = next;
        near = far;
      }
    }
    // Combine simultaneous descendants before mixing into the resting ink.
    // This leaves unrelated siblings grey even at a shared junction.
    for (const limb of lit) {
      for (let j = 8 * limb; j < 8 * limb + 8; j += 4) {
        const weight = sums[j + 3];
        if (!weight) {
          if (waves) illuminate(waves, j * 1.5, rgba, j, rest[j], rest[j + 3]);
          continue;
        }
        // Contact-only drawings without zero ordinates retain their ink.
        const t = Math.min(1, weight);
        for (let k = j; k < j + 3; k++)
          rgba[k] = rest[k] * (1 - t) + sums[k] * t / weight;
        rgba[j + 3] = rest[j + 3] + t * Math.max(0, 0.85 - rest[j + 3]);
      }
    }
  }

  function update(levels, hue, themeChanged, delta, count, reproject) {
    let changed = themeChanged, animating = false;
    if (themeChanged) {
      rest.set(rgba);
      for (let slot = roots; slot < emitters.length; slot++) {
        const emitter = emitters[slot];
        if (emitter) emitter.color = hue(indices[slot]);
      }
    }
    for (let slot = roots; slot < count; slot++) {
      const tip = indices[slot];
      if (!levels[slot] || lights.has(tip)) continue;
      lights.set(tip, { slot, level: 0, progress: 0, color: hue(tip), field: fields[slot] });
    }
    for (const [tip, light] of lights) {
      const target = light.slot < count ? levels[light.slot] : 0;
      if (themeChanged) light.color = hue(tip);
      if (target && light.level === target && light.progress === 1) continue;
      changed = true;
      if (target) {
        light.level = target;
        light.progress = Math.min(1, light.progress + delta / 0.36);
        if (light.progress < 1) animating = true;
      } else {
        light.level -= delta / 0.2;
        if (light.level <= 0 || light.slot >= count) lights.delete(tip);
        else animating = true;
      }
      const emitter = emitters[light.slot];
      const f = light.field?.source;
      if (f && light.level > 0) light.power = exposure(light.level * (f[0] ** 2 + f[1] ** 2));
      if (emitter) emitter.power = emitter.steady + (lights.has(tip) ? light.power : 0);
    }
    // Restore the unmixed wire colors before a new camera-space mask,
    // even if the front itself has stopped moving.
    if (changed || (reproject && lit.size)) paint();
    return { changed, animating };
  }
  return { lights, rest, lit, fields, emitters, restingVolume, update };
}

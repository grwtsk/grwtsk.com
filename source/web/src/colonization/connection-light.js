import { propagated } from './wire-shading.js';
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
  const painted = new Float32Array(rgba.length);
  let revision = 0;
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

  function add(index, color, level) {
    sums[index] += level * color.r;
    sums[index + 1] += level * color.g;
    sums[index + 2] += level * color.b;
    sums[index + 3] += level;
  }

  // Once a full-strength front has reached the root, its signed wave at
  // each joint depends only on the resting path and the current palette.
  // Multi-vote buds still add each part separately to the shared limb
  // so the order of floating-point additions stays the same.
  function steadyPath(tip, { field, color }) {
    let joints = 1;
    for (let i = tip; i >= roots; i = nodes[i].parent) joints++;
    const path = new Float64Array(6 * joints);
    addWave(path, 0, field, 0, color, 1);
    let at = 6;
    for (let i = tip; i >= roots; i = nodes[i].parent) {
      const distance = 1 - length[nodes[i].parent] / length[tip];
      addWave(path, at, field, distance, color, 1);
      at += 6;
    }
    return path;
  }

  function paint(shader = false) {
    if (lit.size || shader) {
      rgba.set(rest);
      sums.fill(0);
      if (waves) waves.fill(0);
      lit.clear();
    }
    for (const [tip, light] of lights) {
      if (light.level === 1 && light.progress === 1 && light.field?.parts.length === 1) {
        const path = light.path ??= steadyPath(tip, light);
        let at = 0;
        for (let i = tip; i >= roots; i = nodes[i].parent) {
          const j = i - roots;
          lit.add(j);
          for (let c = 0; c < 6; c++) {
            waves[12 * j + c] += path[at + 6 + c];
            waves[12 * j + 6 + c] += path[at + c];
          }
          at += 6;
        }
        continue;
      }
      let near = front(light, 0);
      const { field, color } = light;
      if (field) addWave(waves, 12 * (tip - roots) + 6, field, 0, color, near);
      for (let i = tip; i >= roots && near; i = nodes[i].parent) {
        const j = i - roots, parent = nodes[i].parent;
        const next = 1 - length[parent] / length[tip];
        const far = front(light, next);
        lit.add(j);
        if (field) addWave(waves, 12 * j, field, next, color, far, 12 * (parent - roots) + 6);
        else {
          add(8 * j, color, far);
          add(8 * j + 4, color, near);
        }
        near = far;
      }
    }
    // Combine simultaneous descendants before mixing into the resting ink.
    // This leaves unrelated siblings grey even at a shared junction.
    for (const limb of lit) {
      for (let j = 8 * limb; j < 8 * limb + 8; j += 4) {
        const weight = sums[j + 3];
        if (!weight) {
          if (shader && waves) {
            const k = j * 1.5;
            for (let c = 0; c < 3; c++)
              rgba[j + c] = waves[k + 2 * c] ** 2 + waves[k + 2 * c + 1] ** 2;
            rgba[j + 3] = propagated;
          } else if (waves) illuminate(waves, j * 1.5, rgba, j, rest[j], rest[j + 3]);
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

  // A lighting worker may receive nonconsecutive frames. Send the fronts
  // in summation order, including the decay of contacts already released.
  function snapshot(data) {
    const length = 5 * lights.size;
    if (!data || data.length < length) data = new Float64Array(Math.max(length, 2 * (data?.length ?? 0)));
    let i = 0;
    for (const source of lights.values()) {
      data[i++] = source.slot;
      data[i++] = source.level;
      data[i++] = source.progress;
      data[i++] = source.revision;
      data[i++] = source.power;
    }
    return data;
  }

  function palette(hue, themeChanged) {
    if (themeChanged) {
      rest.set(rgba);
      for (let slot = roots; slot < emitters.length; slot++) {
        const emitter = emitters[slot];
        if (emitter) emitter.color = hue(indices[slot]);
      }
    }
  }

  const cached = [];
  function restore(data, hue, themeChanged, shader) {
    palette(hue, themeChanged);
    if (themeChanged) cached.length = 0;
    for (const { slot } of lights.values()) {
      const emitter = emitters[slot];
      if (emitter) emitter.power = emitter.steady;
    }
    lights.clear();
    for (let i = 0; i < data.length; i += 5) {
      const slot = data[i], tip = indices[slot];
      const light = cached[slot] ??= { slot, field: fields[slot], color: hue(tip) };
      light.level = data[i + 1];
      light.progress = data[i + 2];
      light.revision = data[i + 3];
      light.power = data[i + 4];
      lights.set(tip, light);
      const emitter = emitters[slot];
      if (emitter) emitter.power = emitter.steady + light.power;
    }
    paint(shader);
    return { changed: true };
  }

  let deferred = false;
  function update(levels, hue, themeChanged, delta, count, reproject, defer = false) {
    let changed = themeChanged || deferred, animating = false;
    deferred = defer;
    palette(hue, themeChanged);
    for (let slot = roots; slot < count; slot++) {
      const tip = indices[slot];
      if (!levels[slot] || lights.has(tip)) continue;
      lights.set(tip, { slot, level: 0, progress: 0, color: hue(tip), field: fields[slot] });
    }
    for (const [tip, light] of lights) {
      const target = light.slot < count ? levels[light.slot] : 0;
      const steady = target && light.level === target && light.progress === 1;
      if (steady && !themeChanged) continue;
      light.revision = ++revision;
      if (themeChanged) {
        light.color = hue(tip);
        light.path = undefined;
      }
      if (steady) continue;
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
    if (defer) return { changed, animating };
    // Restore the unmixed wire colors before a new camera-space mask,
    // even if the front itself has stopped moving.
    if (changed) {
      paint();
      if (lit.size) painted.set(rgba);
    } else if (reproject && lit.size) rgba.set(painted);
    return { changed, animating };
  }
  return { lights, rest, lit, fields, emitters, restingVolume, update, snapshot, restore };
}

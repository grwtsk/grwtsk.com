// One front per bud, measured in seconds on the animation clock. For a
// crossing shorter than the travel time, only the part reached fades out.
export function front(light, distance) {
  if (!light) return 0;
  const t = Math.min(1, Math.max(0, 4 * light.progress - 3 * distance));
  return light.level * t * t * (3 - 2 * t);
}

export function connectionLight({ nodes, roots }, indices, rgba) {
  const lights = new Map();
  const lit = new Set();
  const rest = new Float32Array(rgba.length), sums = new Float32Array(rgba.length);
  // Use the resting path so fluid motion cannot make a front run backwards.
  const length = new Float64Array(nodes.length);
  for (let i = roots; i < nodes.length; i++) {
    const { parent, position: [x, y, z] } = nodes[i];
    const [u, v, w] = nodes[parent].position;
    length[i] = length[parent] + (Math.hypot(x - u, y - v, z - w) || Number.EPSILON);
  }

  function add(index, color, level) {
    sums[index] += level * color.r;
    sums[index + 1] += level * color.g;
    sums[index + 2] += level * color.b;
    sums[index + 3] += level;
  }

  function paint() {
    for (const limb of lit) {
      rgba.set(rest.subarray(8 * limb, 8 * limb + 8), 8 * limb);
      sums.fill(0, 8 * limb, 8 * limb + 8);
    }
    lit.clear();
    for (const [tip, light] of lights) {
      let near = front(light, 0);
      for (let i = tip; i >= roots && near; i = nodes[i].parent) {
        const j = i - roots;
        const far = front(light, 1 - length[nodes[i].parent] / length[tip]);
        lit.add(j);
        add(8 * j, light.color, far);
        add(8 * j + 4, light.color, near);
        near = far;
      }
    }
    // Combine simultaneous descendants before mixing into the resting ink.
    // This leaves unrelated siblings grey even at a shared junction.
    for (const limb of lit) {
      for (let j = 8 * limb; j < 8 * limb + 8; j += 4) {
        const weight = sums[j + 3];
        if (!weight) continue;
        const t = Math.min(1, weight);
        for (let k = j; k < j + 3; k++)
          rgba[k] = rest[k] * (1 - t) + sums[k] * t / weight;
        rgba[j + 3] = rest[j + 3] + t * Math.max(0, 0.85 - rest[j + 3]);
      }
    }
  }

  function update(levels, hue, themeChanged, delta, count) {
    let changed = themeChanged, animating = false;
    if (themeChanged) rest.set(rgba);
    for (let slot = roots; slot < count; slot++) {
      const tip = indices[slot];
      if (!levels[slot] || lights.has(tip)) continue;
      lights.set(tip, { slot, level: 0, progress: 0, color: hue(tip) });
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
    }
    if (changed) paint();
    return { changed, animating };
  }
  return { lights, rest, lit, update };
}

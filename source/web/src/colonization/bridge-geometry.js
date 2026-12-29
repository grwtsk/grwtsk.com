import { front } from './connection-light.js';
import { addWave, illuminate } from './interference.js';

// A bridge is a second relation on the growth nodes. It never becomes a
// parent, a growth vote, a pickable point or a constraint in the tree solve.
// Read both handles from the very same displaced limbs as the branches.
export function bridgeCurves(trace, wires, focusPrime) {
  const { bridges, roots, votes, buds } = trace;
  const positions = new Float32Array(6 * bridges.length);
  const handles = new Float32Array(6 * bridges.length);
  const rgba = new Float32Array(8 * bridges.length);
  const profiles = new Array(bridges.length);
  const emission = new Array(bridges.length);
  const wave = new Float64Array(6);
  const ends = wires.endpoints.array, controls = wires.controls.array;
  const opacity = new Float32Array(bridges.length);
  let lo = Infinity, hi = 0;
  for (const { weight } of bridges) {
    lo = Math.min(lo, weight);
    hi = Math.max(hi, weight);
  }
  const focused = i => focusPrime && (buds?.get(i)?.prime === focusPrime ||
    votes[i].some(vote => vote.label === focusPrime));
  for (const [i, { a, b, weight }] of bridges.entries()) {
    const strength = lo === hi ? 0.5 : (weight - lo) / (hi - lo);
    // The long spans overlap densely near the center. Give the strongest
    // contacts more contrast while retaining every supported pair.
    opacity[i] = (focused(a) || focused(b) ? 0.32 : 0.015) + 0.14 * strength ** 3;
  }

  // Bisect the incoming branch direction and the chord. Averaging the
  // two equal-length vectors limits each handle to one third of the span,
  // so the controls stay ordered even for oppositely pointing branches.
  function handle(i, j, source, length) {
    if (source < 0) {
      // A target captured by a root at birth zero has no incoming limb.
      for (let k = 0; k < 3; k++) handles[i + k] = (2 * positions[i + k] + positions[j + k]) / 3;
      return;
    }
    const x = positions[i] - controls[source];
    const y = positions[i + 1] - controls[source + 1];
    const z = positions[i + 2] - controls[source + 2];
    const scale = length / (Math.hypot(x, y, z) || 1);
    for (let k = 0; k < 3; k++) {
      const p = positions[i + k];
      handles[i + k] = p + (positions[j + k] - p + scale * (p - controls[source + k])) / 6;
    }
  }
  function connect(i, a, b, rootPositions) {
    const j = i + 3, u = 6 * (a - roots) + 3, v = 6 * (b - roots) + 3;
    for (let k = 0; k < 3; k++) {
      positions[i + k] = u < 0 ? rootPositions[3 * a + k] : ends[u + k];
      positions[j + k] = v < 0 ? rootPositions[3 * b + k] : ends[v + k];
    }
    const length = Math.hypot(positions[j] - positions[i], positions[j + 1] - positions[i + 1],
      positions[j + 2] - positions[i + 2]);
    handle(i, j, u, length);
    handle(j, i, v, length);
  }

  let count = 0;
  function move(time, changed, rootPositions) {
    // Birth is the later capture. Only draw between fully grown branches.
    if (changed) count = 0;
    while (count && bridges[count - 1].birth > time) count--;
    while (count < bridges.length && bridges[count].birth <= time) {
      const { a, b } = bridges[count];
      connect(6 * count, a, b, rootPositions);
      count++;
    }
    return count;
  }
  // Split the wire at the edges of each moving front and at its actual
  // extrema. Front boundaries and valleys shape the gradient only.
  function shade(ink, lights) {
    profiles.fill(undefined);
    emission.fill(undefined);
    for (let i = 0; i < count; i++) {
      const { a, b, field } = bridges[i];
      const left = lights.get(a), right = lights.get(b);
      if (!left && !right) {
        const start = 8 * i;
        rgba.fill(ink, start, start + 7);
        rgba[start + 3] = rgba[start + 7] = opacity[i];
        continue;
      }
      const distances = new Set([0, 1]), peaks = new Set();
      function append(light, reverse) {
        if (!light) return;
        const position = d => Math.fround(reverse ? 1 - d : d);
        const edge = 4 * light.progress / 3;
        for (const d of [edge - 1 / 3, edge])
          if (d > 0 && d < 1) distances.add(position(d));
        if (!field) return;
        const k = field.knots;
        for (let j = 3; j < k.length - 3 && k[j] < edge; j += 3) {
          const t = position(k[j]);
          distances.add(t);
          if (t > 0 && t < 1 && k[j + 1] > 0 && k[j + 1] > k[j - 2] && k[j + 1] > k[j + 4])
            peaks.add(t);
        }
      }
      append(left, false);
      append(right, true);
      const profile = profiles[i] = new Float32Array(5 * distances.size);
      const lamps = new Float32Array(5 * peaks.size);
      let j = 0, used = 0;
      for (const t of [...distances].sort((a, b) => a - b)) {
        profile[j++] = t;
        const x = front(left, t), y = front(right, 1 - t);
        if (field) {
          wave.fill(0);
          if (x) addWave(wave, 0, field, t, left.color, x);
          if (y) addWave(wave, 0, field, 1 - t, right.color, y);
          const peak = peaks.has(t);
          illuminate(wave, 0, profile, j, ink, opacity[i], peak ? lamps : undefined, used + 1);
          if (peak && lamps[used + 4] > 0) {
            lamps[used] = t;
            used += 5;
          }
        } else {
          const u = x * (1 - y * t), v = y * (1 - x * (1 - t));
          const base = ink * (1 - u - v);
          profile[j] = base + (u && u * left.color.r) + (v && v * right.color.r);
          profile[j + 1] = base + (u && u * left.color.g) + (v && v * right.color.g);
          profile[j + 2] = base + (u && u * left.color.b) + (v && v * right.color.b);
          profile[j + 3] = opacity[i] + (0.85 - opacity[i]) * (u + v);
        }
        j += 4;
      }
      rgba.set(profile.subarray(1, 5), 8 * i);
      rgba.set(profile.subarray(-4), 8 * i + 4);
      if (used) emission[i] = lamps.subarray(0, used);
    }
  }
  return { positions, handles, rgba, profiles, emission, move, shade };
}

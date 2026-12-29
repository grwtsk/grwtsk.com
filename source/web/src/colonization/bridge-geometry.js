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
  const stops = new Float32Array(12 * bridges.length);
  const lit = new Uint8Array(bridges.length);
  const emission = new Float32Array(stops.length);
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
  // Long bridges have three intermediate stops so the color travels from
  // the struck end before reaching the opposite tip. When both ends light,
  // interpolate between their colors over the part reached by both fronts.
  function shade(ink, lights) {
    emission.fill(0);
    for (let i = 0; i < count; i++) {
      const { a, b, field } = bridges[i];
      const left = lights.get(a), right = lights.get(b);
      lit[i] = left || right ? 1 : 0;
      for (let k = 0; k <= 4; k++) {
        const t = k / 4, x = front(left, t), y = front(right, 1 - t);
        const u = x * (1 - y * t), v = y * (1 - x * (1 - t));
        const out = k === 0 || k === 4 ? rgba : stops;
        const j = out === rgba ? 8 * i + k : 12 * i + (k - 1) * 4;
        if (field && (x || y)) {
          wave.fill(0);
          if (x) addWave(wave, 0, field, t, left.color, x);
          if (y) addWave(wave, 0, field, 1 - t, right.color, y);
          illuminate(wave, 0, out, j, ink, opacity[i], out === stops ? emission : undefined, j);
          continue;
        }
        const base = ink * (1 - u - v);
        out[j] = base + (u && u * left.color.r) + (v && v * right.color.r);
        out[j + 1] = base + (u && u * left.color.g) + (v && v * right.color.g);
        out[j + 2] = base + (u && u * left.color.b) + (v && v * right.color.b);
        out[j + 3] = opacity[i] + (0.85 - opacity[i]) * (u + v);
      }
    }
  }
  return { positions, handles, rgba, stops, emission, lit, move, shade };
}

import { k0 } from '../k-theory/k0.js';
import { channelRanges, collisionColors } from './collisions.js';
import { referenceRadius } from './circle.js';
import { zeroVortex } from './zero-vortex.js';
import { vortexRoots } from './vortex.js';
import { collisionTargets, countLinks, pairsOf, pairSlot, influence } from './space.js';

function decodeSupport({ base, bits, data }, width) {
  const bytes = atob(data);
  const size = pairsOf(width);
  if (!Number.isInteger(base) || base < 0 || !Number.isInteger(bits) || bits < 0 || bits > 32 ||
      bytes.length !== Math.ceil(size * bits / 8)) throw new RangeError('Invalid pair table');
  const support = new Uint32Array(size);
  const radix = 2 ** bits;
  let word = 0, used = 0, index = 0;
  for (let i = 0; i < support.length; i++) {
    while (used < bits) {
      word += bytes.charCodeAt(index++) * 2 ** used;
      used += 8;
    }
    support[i] = base + word % radix;
    word = Math.floor(word / radix);
    used -= bits;
  }
  return support;
}

// Every directed contact p → q belongs to the orbit marked by p. Keep
// separate lineages even when two directions project to the same pixel.
function fromContacts({ primes, ordinates, vortex, light }, support) {
  const zeros = vortex?.zeros;
  const primeSpin = zeros ? vortex.primeSpin : vortex?.spin;
  if (zeros && (zeros.count !== ordinates || !Array.isArray(zeros.density) ||
      zeros.density.length !== Math.ceil(Math.sqrt(ordinates)) ||
      !zeros.density.every(n => Number.isSafeInteger(n) && n >= 0) ||
      zeros.density.reduce((a, b) => a + b, 0) !== ordinates ||
      !Number.isFinite(zeros.current) || Math.abs(zeros.current) > 1 ||
      vortex.spin !== primeSpin * zeros.current))
    throw new RangeError('Invalid zero circulation');
  if (!Array.isArray(vortex?.roots) || !primes.length || vortex.roots.length !== primes.length ||
      !(vortex.real > 0 && vortex.imaginary > 0 && Number.isFinite(vortex.spin) &&
        primeSpin === vortex.imaginary / vortex.real && primeSpin > 0))
    throw new RangeError('Invalid vortex circulation');
  const eligible = new Map();
  const roots = vortex.roots.map(({ prime, x, y, mass, arc, remaining }, i, marks) => {
    if (prime !== primes[i][0] || (i && prime <= marks[i - 1].prime) ||
        !(mass > 0 && arc > 0 && arc <= remaining && remaining <= 2 * Math.PI &&
          (!i || remaining < marks[i - 1].remaining) && Math.abs(Math.hypot(x, y) - 1) < 1e-12))
      throw new RangeError('Invalid vortex mark');
    if (zeros) {
      const { sumX, sumY, count } = marks[i];
      const angle = Math.atan2(vortex.imaginary, vortex.real) - remaining + Math.atan2(sumY, sumX);
      if (count !== primes[i][1] || !Number.isFinite(sumX) || !Number.isFinite(sumY) ||
          !(Math.hypot(sumX, sumY) > Number.EPSILON * count) ||
          !(Math.hypot(x - Math.cos(angle), y - Math.sin(angle)) < 1e-12))
        throw new RangeError('Invalid zero direction');
    }
    eligible.set(prime, [i]);
    return [referenceRadius * x, referenceRadius * y, 0];
  });
  const rootLabels = primes.map(([p]) => [p]);
  let collisions = 0;
  for (const [, m, color] of primes) {
    const mass = pairsOf(m);
    if (!Array.isArray(color) || color.length !== 3 ||
        !color.every(n => Number.isSafeInteger(n) && n >= 0) ||
        color[0] + color[1] + color[2] !== mass)
      throw new RangeError('Invalid collision counts');
    collisions += mass;
  }
  const attractors = collisionTargets(primes, support);
  for (const point of attractors) {
    point.eligible = eligible.get(point.label);
    if (light && point.partner !== null)
      point.field = light[pairSlot(point.eligible[0], eligible.get(point.partner)[0])];
  }
  const weightUnit = attractors.length
    ? attractors.reduce((sum, point) => sum + point.weight, 0) / attractors.length : 1;
  return {
    attractors, collisions, weightUnit, ordinates,
    roots, rootLabels, spin: vortex.spin, axialSpeed: zeros?.current, density: zeros?.density,
    circular: true, independentRoots: true,
    colorRange: channelRanges(primes.map(row => row[2])),
    influence, kill: 0.075, step: 0.05, maxSteps: 320, maxNodes: 160000, splitOnStall: true,
  };
}

// The browser only consumes the precomputed marks. Rollup can remove the
// evaluator and the uncompressed reference path from the production view.
export function bankField(state) {
  if (!state.vortex?.zeros) throw new RangeError('Missing zero projection');
  return fromContacts(state, decodeSupport(state.support, state.primes.length));
}

export function treeField(state) {
  if (state.ordinates !== undefined) return bankField(state);

  // The reference field computes the same counts directly from the rows.
  const terms = k0(state.total);
  if (!terms.length || terms.some(([, n]) => BigInt(n) < 0n))
    throw new RangeError('Expected a nonempty effective class');
  const columns = new Map(terms.map(([p], i) => [p, i]));
  const counts = new Uint32Array(terms.length);
  const rows = state.frames.map(({ weights }) => weights.map(({ p, weight }) => {
    if (typeof weight !== 'string' || !weight.trim() || !(Math.abs(Number(weight)) <= 1))
      throw new RangeError('Invalid observation');
    const i = columns.get(p);
    if (i === undefined) throw new RangeError('Unknown point observation');
    counts[i]++;
    return i;
  }));
  if (counts.includes(0)) throw new RangeError('Missing point observation');
  const colors = collisionColors(terms.length, rows);
  const primes = terms.map(([p], i) => [p, counts[i], colors[i]]);
  const support = countLinks(terms.length, rows);
  // Synthetic contact-only fixtures have no frequency coordinate. When
  // supplied, each frame's single ordinate travels with its selections.
  const labels = primes.map(([p]) => p);
  let vortex;
  if (state.frames.some(f => f.heights !== undefined)) {
    const heights = state.frames.map(({ heights }) => {
      if (heights?.length !== 1) throw new RangeError('Expected one ordinate per row');
      return Number(heights[0]);
    });
    const offsets = [0];
    for (const row of rows) offsets.push(offsets.at(-1) + row.length);
    vortex = zeroVortex({ heights, primes: labels, offsets, picks: rows.flat() }, labels.map((_, i) => i));
  } else vortex = vortexRoots(labels);
  return fromContacts({ primes, ordinates: rows.length, vortex }, support);
}

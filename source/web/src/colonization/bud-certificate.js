// Build-only verification. Recount directly from the selected rows, without
// decoding the packed triangle or using the renderer’s collision channels.
import assert from 'node:assert/strict';
import { bankField } from './field.js';
import { referenceRadius } from './circle.js';
import { growthTrace } from './trace.js';
import { spatialTrace } from './spatial.js';
import { primesThrough } from '../k-theory/k0.js';
import { constructiveSide, phaseRate } from './phase-bounds.js';

// Check that the tighter display arcs still cover every row by actual
// shared crossings. Recount these apart from ordinary pair support.
function certifyCrossings({ heights, primes, range, offsets, picks }) {
  const { lastPrime, previousPrime, completed, critical } = range;
  assert.equal(range.rule, 'first-shared-phase-crossing');
  assert.deepEqual(primes, [...primesThrough(lastPrime)]);
  assert.equal(primes.at(-1), lastPrime);
  assert.equal(primes.at(-2), previousPrime);
  assert.equal(completed.length, primes.length);
  assert.equal(completed.reduce((a, b) => a + b), heights.length);
  assert.ok(completed.at(-1) > 0);
  assert.equal(heights[critical.rank - 1], critical.height);
  const bounds = primes.map(phaseRate);
  // A shorter prefix cannot cover the critical row. Check every
  // possible earlier opposite-side pair, including outside its arc.
  const earlier = bounds.slice(0, -1).map(b => constructiveSide(critical.height, b));
  for (let i = 0; i < earlier.length; i++) {
    if (!earlier[i]) continue;
    for (let j = 0; j < i; j++) if (earlier[i] === -earlier[j]) {
      for (const h of heights) if (h !== critical.height) {
        const a = constructiveSide(h, bounds[i]);
        assert.ok(!a || a !== -constructiveSide(h, bounds[j]), 'An earlier shared crossing exists');
      }
    }
  }

  const width = primes.length;
  const support = new Uint32Array(width * width);
  const signs = new Int8Array(picks.length);
  for (let r = 0; r < heights.length; r++) {
    const start = offsets[r], end = offsets[r + 1];
    let both = false;
    for (let i = start; i < end; i++) {
      const p = picks[i], a = signs[i] = constructiveSide(heights[r], bounds[p]);
      assert.ok(a, 'Selected phase has nonpositive contribution');
      for (let j = start; j < i; j++) if (a !== signs[j]) {
        const q = picks[j];
        support[p * width + q]++;
        support[q * width + p]++;
        both = true;
      }
    }
    assert.ok(both, 'Selected arc does not straddle the peak');
  }
  // Every selected opposite-side pair must have a second frequency.
  let minSupport = Infinity, pairs = 0;
  for (let i = 1; i < width; i++) for (let j = 0; j < i; j++) {
    const n = support[i * width + j];
    if (n) {
      assert.ok(n > 1, 'Unshared crossing after phase selection');
      minSupport = Math.min(minSupport, n);
      pairs++;
    }
  }
  return { pairs, minSupport };
}

function recount({ primes, offsets, picks }) {
  const width = primes.length;
  const index = new Map(primes.map((p, i) => [p, i]));
  const sizes = new Uint32Array(width);
  const common = new Uint32Array(width * width);
  for (let r = 0; r + 1 < offsets.length; r++) {
    const row = offsets[r];
    for (let i = row; i < offsets[r + 1]; i++) {
      const p = picks[i];
      sizes[p]++;
      for (let j = row; j < i; j++) {
        const q = picks[j];
        common[p * width + q]++;
        common[q * width + p]++;
      }
    }
  }
  return ({ label, partner, weight, splitPairs, reverseSplitPairs }) => {
    const i = index.get(label), j = index.get(partner);
    const both = common[i * width + j];
    assert.ok(both >= 2 && both <= sizes[i]);
    assert.equal(weight, both * (both - 1) / 2);
    // Partition all pairs at p into both choosing q, neither, and exactly one.
    const neither = sizes[i] - both;
    const split = sizes[i] * (sizes[i] - 1) / 2 - weight - neither * (neither - 1) / 2;
    assert.equal(splitPairs, split);
    const other = sizes[j] - both;
    const reverse = sizes[j] * (sizes[j] - 1) / 2 - weight - other * (other - 1) / 2;
    assert.equal(reverseSplitPairs, reverse);
    return split + reverse;
  };
}

// An independent check of primality and minimality for every output.
// Every composite in the interval has a divisor in this sieve.
function trialDivision(maximum) {
  const limit = Math.ceil(Math.sqrt(maximum));
  const composite = new Uint8Array(limit + 1), primes = [];
  for (let d = 2; d <= limit; d++) {
    if (composite[d]) continue;
    primes.push(d);
    for (let k = d * d; k <= limit; k += d) composite[k] = 1;
  }
  return candidate => {
    if (candidate < 2) return false;
    for (const p of primes) {
      if (p * p > candidate) break;
      if (candidate % p === 0) return false;
    }
    return true;
  };
}

// Recover the current from planar determinants, independently of the
// sine-of-gap calculation. Recount sectors and moments from the raw rows.
function certifyZeros({ heights, primes, offsets, picks }, { roots, zeros, primeSpin, spin }) {
  const density = new Array(Math.ceil(Math.sqrt(heights.length))).fill(0);
  const moments = primes.map(() => [0, 0, 0]);
  let a = 0, b = 0, total = 0;
  for (let i = 0; i < heights.length; i++) {
    const x = Math.cos(heights[i]), y = Math.sin(heights[i]);
    const phase = Math.atan2(y, x) / (2 * Math.PI);
    density[Math.floor((phase < 0 ? phase + 1 : phase) * density.length)]++;
    total += a * y - b * x;
    a = x;
    b = y;
    for (let k = offsets[i]; k < offsets[i + 1]; k++) {
      const point = moments[picks[k]];
      point[0] += x;
      point[1] += y;
      point[2]++;
    }
  }
  assert.deepEqual(zeros.density, density);
  assert.equal(zeros.count, heights.length);
  assert.ok(Math.abs(total / (heights.length - 1) - zeros.current) < 1e-12);
  assert.equal(spin, primeSpin * zeros.current);
  assert.deepEqual(roots.map(m => [m.sumX, m.sumY, m.count]), moments);
}

export function certifyBuds(bank, state) {
  assert.equal(state.last, bank.heights.at(-1));
  assert.deepEqual(state.range, bank.range);
  const crossings = certifyCrossings(bank);
  assert.deepEqual(state.primes.map(([p]) => p), bank.primes);
  certifyZeros(bank, state.vortex);
  const field = bankField(state);
  const trace = spatialTrace(growthTrace(field));
  assert.equal(trace.reason, 'exhausted');
  const { buds, laplacian } = trace;
  assert.ok(buds.size > 0);
  const { roots, ...vortex } = state.vortex;
  assert.deepEqual(roots.map(r => r.prime), bank.primes);
  assert.equal(new Set(field.roots.map(p => p.join())).size, roots.length);
  assert.ok(vortex.lastPrime > bank.primes.at(-1) && vortex.bounds.angle <= 1e-4);
  let theta = Math.atan2(vortex.imaginary, vortex.real);
  for (const [i, { prime, mass, arc, sumX, sumY }] of roots.entries()) {
    assert.deepEqual(field.rootLabels[i], [prime]);
    const [x, y] = field.roots[i];
    const active = theta + Math.atan2(sumY, sumX);
    assert.ok(Math.hypot(x / referenceRadius - Math.cos(active),
      y / referenceRadius - Math.sin(active)) < 1e-12);
    assert.ok(Math.abs(arc - 2 * Math.PI * mass / vortex.imaginary) < 1e-14);
    theta += arc;
  }
  const check = recount(bank);
  const splits = new Map(trace.targets.map(t => [t, check(t)]));
  const steps = trace.votes.map(row => row.reduce((sum, vote) => sum + splits.get(vote), 0));
  const children = new Set(trace.nodes.map(n => n.parent));
  const isPrime = trialDivision(Math.max(...Array.from(buds.values(), b => b.prime)));
  const sourcePrimes = new Set(bank.primes);
  const records = [];
  let minSeparation = Infinity, maxAdvance = 0, minDistance2 = Infinity;
  const octants = new Array(8).fill(0), packed = new Set();
  for (const [i, { birth, parent }] of trace.nodes.entries()) {
    if (parent < 0 || children.has(i)) continue;
    const { prime, count } = buds.get(i);
    assert.ok(prime >= trace.nodes.length && !sourcePrimes.has(prime));
    const path = [];
    let root = i;
    while (trace.nodes[root].parent >= 0) {
      path.push(steps[root]);
      root = trace.nodes[root].parent;
    }
    assert.equal(path.reduce((sum, step) => sum + BigInt(step), 0n), BigInt(count));
    assert.ok(prime > count && isPrime(prime));
    for (let k = count + 1; k < prime; k++) assert.ok(!isPrime(k));
    const { position } = trace.nodes[i];
    assert.ok(Math.hypot(...position) < 1);
    packed.add(position.map(Math.fround).join(','));
    octants[position.reduce((index, x) => 2 * index + Number(x > 0), 0)]++;
    for (const other of records) {
      minSeparation = Math.min(minSeparation, Math.abs(count - other.count));
      const [x, y, z] = other.position;
      minDistance2 = Math.min(minDistance2,
        (x - position[0]) ** 2 + (y - position[1]) ** 2 + (z - position[2]) ** 2);
    }
    maxAdvance = Math.max(maxAdvance, prime - count);
    const sources = [...new Set(trace.votes[i].map(t => t.label))];
    const rootPrime = roots[root].prime;
    assert.deepEqual(sources, [rootPrime]);
    records.push({ prime, count, birth, rootPrime, steps: path.reverse(), sources, position });
  }
  assert.equal(records.length, buds.size);
  assert.ok(minSeparation > maxAdvance, 'Successor intervals must be disjoint');
  assert.equal(packed.size, buds.size, 'Two buds coincide at rendering precision');
  assert.ok(octants.every(n => n > 0));
  return { ordinates: state.ordinates, range: state.range, crossings, collisions: field.collisions,
    budCount: buds.size, minSeparation, maxAdvance,
    selection: { rule: 'minimal-balanced-phase-arc', incidences: state.incidences,
      histogram: bank.histogram.slice(0, bank.histogram.findLastIndex(n => n > 0) + 1),
      oneSided: bank.oneSided, refined: bank.refined },
    primes: bank.primes, vortex, roots,
    laplacian: { ...laplacian, vertices: bank.primes.length, edges: trace.targets.length / 2,
      minDistance: Math.sqrt(minDistance2), octants }, buds: records };
}

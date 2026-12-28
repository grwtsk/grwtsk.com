// Build-only verification. Recount directly from the selected rows, without
// decoding the packed triangle or using the renderer’s collision channels.
import assert from 'node:assert/strict';
import { bankField } from './field.js';
import { referenceRadius } from './circle.js';
import { growthTrace } from './trace.js';
import { spatialTrace } from './spatial.js';
import { primesThrough } from '../k-theory/k0.js';
import { riemannSiegelLimit } from './phase-bounds.js';

function recount({ primes, offsets, picks }, roots) {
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
  // Independently recover all group profiles used to position the roots.
  const groups = new Map(roots.map(root => [root.score, root]));
  for (let r = 0; r + 1 < offsets.length; r++) {
    let score = 0;
    for (let i = offsets[r]; i < offsets[r + 1]; i++)
      for (let j = offsets[r]; j < i; j++)
        score = Math.max(score, common[picks[i] * width + picks[j]] - 1);
    const root = groups.get(score);
    root.size++;
    for (let i = offsets[r]; i < offsets[r + 1]; i++) root.counts[picks[i]]++;
  }
  return ({ label, partner, weight, splitPairs }) => {
    const i = index.get(label), j = index.get(partner);
    const both = common[i * width + j];
    assert.ok(both >= 2 && both <= sizes[i]);
    assert.equal(weight, both * (both - 1) / 2);
    // Partition all pairs at p into both choosing q, neither, and exactly one.
    const neither = sizes[i] - both;
    const split = sizes[i] * (sizes[i] - 1) / 2 - weight - neither * (neither - 1) / 2;
    assert.equal(splitPairs, split);
    return split;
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

export function certifyBuds(bank, state) {
  assert.equal(state.last, bank.heights.at(-1));
  const lastTerm = riemannSiegelLimit(state.last);
  assert.deepEqual(bank.primes, [...primesThrough(lastTerm)]);
  assert.deepEqual(state.range, { rule: 'riemann-siegel-main-sum', height: state.last,
    lastTerm, lastPrime: bank.primes.at(-1) });
  assert.deepEqual(state.primes.map(([p]) => p), bank.primes);
  const field = bankField(state);
  const trace = spatialTrace(growthTrace(field));
  assert.equal(trace.reason, 'exhausted');
  const { buds, laplacian } = trace;
  assert.ok(buds.size > 0);
  const roots = field.groups.map(([score], i) => ({
    score, size: 0, counts: bank.primes.map(() => 0),
    axis: field.roots[i].slice(0, 2).map(x => x / referenceRadius),
  }));
  const check = recount(bank, roots);
  assert.deepEqual(roots.map(g => [g.score, g.size]), field.groups);
  for (const [i, g] of roots.entries())
    assert.deepEqual(bank.primes.filter((_, k) => g.counts[k]), field.rootLabels[i]);
  const splits = new Map(trace.targets.map(t => [t, check(t)]));
  const steps = trace.votes.map(row => row.reduce((sum, vote) => sum + splits.get(vote), 0));
  const children = new Set(trace.nodes.map(n => n.parent));
  const isPrime = trialDivision(Math.max(...Array.from(buds.values(), b => b.prime)));
  const sources = new Set(bank.primes);
  const records = [];
  let minSeparation = Infinity, maxAdvance = 0, minDistance2 = Infinity;
  const octants = new Array(8).fill(0), packed = new Set();
  for (const [i, { birth, parent }] of trace.nodes.entries()) {
    if (parent < 0 || children.has(i)) continue;
    const { prime, count } = buds.get(i);
    assert.ok(prime >= trace.nodes.length && !sources.has(prime));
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
    records.push({ prime, count, birth, rootScore: roots[root].score, steps: path.reverse(),
      sources: [...new Set(trace.votes[i].map(t => t.label))], position });
  }
  assert.equal(records.length, buds.size);
  assert.ok(minSeparation > maxAdvance, 'Successor intervals must be disjoint');
  assert.equal(packed.size, buds.size, 'Two buds coincide at rendering precision');
  assert.ok(octants.every(n => n > 0));
  return { ordinates: state.ordinates, range: state.range, collisions: field.collisions,
    budCount: buds.size, minSeparation, maxAdvance,
    selection: { rule: 'minimal-balanced-phase-arc', incidences: state.incidences,
      histogram: bank.histogram.slice(0, bank.histogram.findLastIndex(n => n > 0) + 1),
      oneSided: bank.oneSided, refined: bank.refined },
    primes: bank.primes, roots,
    laplacian: { ...laplacian, vertices: bank.primes.length, edges: trace.targets.length / 2,
      minDistance: Math.sqrt(minDistance2), octants }, buds: records };
}

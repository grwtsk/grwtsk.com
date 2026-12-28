// Build-only verification. Recount directly from the selected rows, without
// decoding the packed triangle or using the renderer’s collision channels.
import assert from 'node:assert/strict';
import { treeField } from './field.js';
import { growthTrace } from './trace.js';
import { budIdentities } from './bud-primes.js';

function recount({ primes, count, picks }) {
  const width = primes.length;
  const index = new Map(primes.map((p, i) => [p, i]));
  const sizes = new Uint32Array(width);
  const common = new Uint32Array(width * width);
  for (let row = 0; row < picks.length; row += count) {
    for (let i = row; i < row + count; i++) {
      const p = picks[i];
      sizes[p]++;
      for (let j = row; j < i; j++) {
        const q = picks[j];
        common[p * width + q]++;
        common[q * width + p]++;
      }
    }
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
  const trace = growthTrace(treeField(state));
  assert.equal(trace.reason, 'exhausted');
  const buds = budIdentities(trace);
  assert.equal(buds.size, 2134);
  const check = recount(bank);
  const splits = new Map(trace.targets.map(t => [t, check(t)]));
  const steps = trace.votes.map(row => row.reduce((sum, vote) => sum + splits.get(vote), 0));
  const children = new Set(trace.nodes.map(n => n.parent));
  const isPrime = trialDivision(Math.max(...Array.from(buds.values(), b => b.prime)));
  const sources = new Set(bank.primes);
  const records = [];
  let minSeparation = Infinity, maxAdvance = 0;
  for (const [i, { birth, parent }] of trace.nodes.entries()) {
    if (parent < 0 || children.has(i)) continue;
    const { prime, count } = buds.get(i);
    assert.ok(prime >= trace.nodes.length && !sources.has(prime));
    const path = [];
    for (let v = i; trace.nodes[v].parent >= 0; v = trace.nodes[v].parent) path.push(steps[v]);
    assert.equal(path.reduce((sum, step) => sum + BigInt(step), 0n), BigInt(count));
    assert.ok(prime > count && isPrime(prime));
    for (let k = count + 1; k < prime; k++) assert.ok(!isPrime(k));
    for (const other of records) minSeparation = Math.min(minSeparation, Math.abs(count - other.count));
    maxAdvance = Math.max(maxAdvance, prime - count);
    records.push({ prime, count, birth, steps: path.reverse(),
      sources: [...new Set(trace.votes[i].map(t => t.label))] });
  }
  assert.equal(records.length, buds.size);
  assert.ok(minSeparation > maxAdvance, 'Successor intervals must be disjoint');
  return { ordinates: state.ordinates, budCount: buds.size, minSeparation, maxAdvance, buds: records };
}

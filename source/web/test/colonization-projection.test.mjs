import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { selectBank } from '../src/colonization/bank.js';
import { projectBank } from '../src/colonization/compile.js';
import { treeField } from '../src/colonization/field.js';
import { growthTrace } from '../src/colonization/trace.js';

const prefix = readFileSync(new URL('../public/spectrum/freq-00.bin', import.meta.url)).subarray(0, 3 * 512);
const bank = selectBank([prefix], { limit: 97 });
const projection = projectBank(bank, { samples: 1800 });
const full = {
  ...projection,
  roots: Array.from(bank.heights, (height, row) => [
    row, height, ...Array.from(bank.picks.subarray(row * bank.count, (row + 1) * bank.count),
      i => bank.primes[i]),
  ]),
};

test('the source projection agrees with exhaustive 3D nearest eligible root search', () => {
  const field = treeField(full);
  const winners = new Set();
  for (const target of field.attractors) {
    let root, best = field.influence;
    for (const i of target.eligible) {
      const distance = Math.hypot(...target.position.map((c, j) => c - field.roots[i][j]));
      if (distance < best || (distance === best && root === undefined)) {
        root = i;
        best = distance;
      }
    }
    if (root !== undefined) winners.add(root);
  }
  assert.ok(winners.size > 0 && winners.size < full.roots.length);
  assert.deepEqual(projection.roots, full.roots.filter(([i]) => winners.has(i)));
  assert.throws(() => treeField(projection, { samples: 2000 }), /Reproject/);
});

test('skipping losing roots preserves the entire growth trace, captures and vote history', () => {
  const compact = treeField(JSON.parse(JSON.stringify(projection)));
  const uncompressed = treeField(full);
  const a = growthTrace(compact), b = growthTrace(uncompressed);
  assert.ok(a.limbs.length > 10);
  assert.equal(compact.collisions, uncompressed.collisions);
  assert.equal(a.reason, b.reason);
  assert.deepEqual(a.limbs, b.limbs);
  assert.deepEqual(a.targets.map(t => t.death), b.targets.map(t => t.death));
  const votes = t => t.votes.slice(t.roots).map(row => row.map(v => [v.position, v.weight, v.label]));
  assert.deepEqual(votes(a), votes(b));
  const parents = (trace, field) => trace.nodes.slice(trace.roots).map(({ parent }) =>
    parent < trace.roots ? field.sourceRanks[parent] : field.ordinates + parent - trace.roots);
  assert.deepEqual(parents(a, compact), parents(b, uncompressed));
});

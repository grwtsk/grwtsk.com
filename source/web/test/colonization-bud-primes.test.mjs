import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { spatialTrace } from '../src/colonization/spatial.js';
import { budIdentities } from '../src/colonization/bud-primes.js';
import { treeField } from '../src/colonization/field.js';
import { growthTrace, visibleAt } from '../src/colonization/trace.js';
import { drawingGeometry } from '../src/colonization/render.js';
import { openCollective } from '../collective.mjs';

const read = name => JSON.parse(readFileSync(new URL('../.generated/' + name, import.meta.url)));
const state = read('colony.json');
const trace = spatialTrace(growthTrace(treeField(state)));

test('every terminal history has a separate certified successor interval', () => {
  const { ordinates, buds, budCount, minSeparation, maxAdvance } = read('bud-primes.json');
  assert.equal(ordinates, 6_000_000);
  assert.equal(budCount, 1891);
  assert.ok(budCount > state.primes.length);
  assert.equal(buds.length, budCount);
  const ordered = buds.toSorted((a, b) => a.count - b.count);
  assert.equal(minSeparation, Math.min(...ordered.slice(1).map((b, i) => b.count - ordered[i].count)));
  assert.equal(maxAdvance, Math.max(...buds.map(b => b.prime - b.count)));
  assert.ok(minSeparation > maxAdvance);
  const expected = new Map(buds.map(b => [b.prime, b]));
  assert.equal(expected.size, budCount);
  assert.equal(trace.buds.size, budCount);
  const splits = new Map(trace.targets.map(t => [t.label + '/' + t.partner, t.splitPairs]));
  const directed = new Map(), splitCounts = new Set();
  for (const [node, { count, prime }] of trace.buds) {
    const entry = expected.get(prime);
    assert.ok(expected.delete(prime));
    assert.equal(count, entry.count);
    assert.ok(Number.isSafeInteger(prime) && prime > count && count > trace.nodes.length);
    assert.equal(entry.birth, trace.nodes[node].birth);
    assert.deepEqual(new Set(entry.sources), new Set(trace.votes[node].map(t => t.label)));
    let sum = 0;
    const steps = [];
    let i = node;
    for (; trace.nodes[i].parent >= 0; i = trace.nodes[i].parent) {
      let step = 0;
      for (const vote of trace.votes[i]) {
        const reverse = splits.get(vote.partner + '/' + vote.label);
        assert.equal(vote.reverseSplitPairs, reverse);
        sum += vote.splitPairs;
        step += vote.splitPairs + reverse;
      }
      steps.push(step);
    }
    assert.equal(entry.rootPrime, state.vortex.roots[i].prime);
    assert.deepEqual(entry.sources, [entry.rootPrime]);
    if (!directed.has(sum)) directed.set(sum, []);
    directed.get(sum).push(prime);
    splitCounts.add(count);
    assert.deepEqual(entry.steps, steps.reverse());
    assert.equal(steps.reduce((a, b) => a + b, 0), count);
  }
  assert.equal(expected.size, 0);
  // A one-way count now ties two paths. Including the reverse split
  // separates them without a special case in the address rule.
  assert.equal(directed.size, budCount - 1);
  assert.deepEqual(directed.get(967_472_050_154).sort((a, b) => a - b),
    [1_946_672_406_733, 1_946_682_048_719]);
  assert.equal(splitCounts.size, budCount);
});

test('arbitrary node renumbering, reversing voters and removing labels preserve each address', () => {
  const reverse = i => i < 0 ? i : trace.nodes.length - 1 - i;
  const nodes = trace.nodes.toReversed().map(({ parent }) => ({ parent: reverse(parent) }));
  const votes = trace.votes.toReversed().map(row => row.toReversed()
    .map(({ splitPairs, reverseSplitPairs }) => ({ splitPairs, reverseSplitPairs })));
  const result = budIdentities({ nodes, votes });
  assert.equal(result.size, trace.buds.size);
  for (const [i, record] of trace.buds) assert.deepEqual(result.get(reverse(i)), record);
});

test('reversing roots and targets before growth preserves the identities at every terminal vote', () => {
  const field = treeField(state);
  field.roots.reverse();
  const mapped = new Map();
  for (const t of field.attractors.reverse()) {
    if (!mapped.has(t.eligible)) mapped.set(t.eligible, t.eligible.map(i => field.roots.length - 1 - i));
    t.eligible = mapped.get(t.eligible);
  }
  const other = spatialTrace(growthTrace(field));
  function addresses(t) {
    const result = new Map();
    for (const [node, { prime }] of t.buds) {
      for (const { label, partner } of t.votes[node]) {
        const vote = [t.nodes[node].birth, label, partner].join('/');
        assert.ok(!result.has(vote));
        result.set(vote, prime);
      }
    }
    return result;
  }
  assert.deepEqual(addresses(other), addresses(trace));
  for (const [prime, point] of other.positions)
    point.forEach((x, k) => assert.ok(Math.abs(x - trace.positions.get(prime)[k]) < 1e-11));
});

test('both directions of a split must contribute exact nonnegative counts', () => {
  const nodes = [{ parent: -1 }, { parent: 0 }];
  for (const field of ['splitPairs', 'reverseSplitPairs']) {
    for (const invalid of [undefined, -1, 0.25, 2 ** 53]) {
      const votes = [[], [{ splitPairs: 5, reverseSplitPairs: 3, [field]: invalid }]];
      assert.throws(() => budIdentities({ nodes, votes }), /Invalid split-pair count/);
    }
  }
  const votes = [[], [{ splitPairs: Number.MAX_SAFE_INTEGER, reverseSplitPairs: 1 }]];
  assert.throws(() => budIdentities({ nodes, votes }), /Inexact bud history/);
});

test('a shared successor is rejected even for unequal histories', () => {
  const nodes = [{ parent: -1 }, { parent: 0 }, { parent: 0 }];
  for (const reverseSplitPairs of [4, 5]) {
    const votes = [[], [{ splitPairs: 4, reverseSplitPairs: 4 }], [{ splitPairs: 4, reverseSplitPairs }]];
    assert.throws(() => budIdentities({ nodes, votes }), /Ambiguous bud prime 11/);
  }
});

test('a large prime emphasizes exactly its own tip and retrieves its original source shares', t => {
  const prime = Math.max(...trace.positions.keys());
  assert.ok(prime > 0xffff_ffff);
  const selected = [...trace.buds].find(([, b]) => b.prime === prime)[0];
  const plain = drawingGeometry(trace), focused = drawingGeometry(trace, prime);
  t.after(plain.dispose);
  t.after(focused.dispose);
  const cut = visibleAt(trace, trace.duration);
  for (const dark of [true, false]) {
    plain.update(cut, dark);
    focused.update(cut, dark);
    const changed = [];
    const a = plain.points.attributes.color, b = focused.points.attributes.color;
    for (let i = 0; i < a.count; i++) if (a.getX(i) !== b.getX(i)) changed.push(i);
    assert.deepEqual(changed, [trace.roots + [...trace.buds.keys()].indexOf(selected)]);
  }
  const collective = openCollective(':memory:', { trace, now: () => 1000 });
  t.after(collective.close);
  const source = trace.votes[selected][0].label;
  const [other, previous] = [...trace.buds].find(([node]) => trace.votes[node][0].label !== source);
  collective.exchange({
    note: prime, before: previous.prime,
    motion: { seconds: 0.2, path: 0, slip: 0, release: 1 },
    train: { gap: 0.2, path: 0, id: '00000000-0000-0000-0000-000000000001' },
  });
  const { edges } = collective.exchange({ note: previous.prime });
  assert.equal(edges.length, 1);
  const [p, q, mass, moment] = edges[0];
  assert.equal(p, trace.votes[other][0].label);
  assert.equal(q, source);
  assert.ok(mass > 0 && Math.abs(moment / mass - 0.2) < 1e-12);
  assert.throws(() => collective.exchange({ note: selected }), RangeError);
  assert.throws(() => collective.exchange({ note: prime - 1 }), RangeError);
});

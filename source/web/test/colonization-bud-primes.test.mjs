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
  assert.equal(budCount, 1188);
  assert.equal(buds.length, budCount);
  assert.equal(minSeparation, 4886);
  assert.equal(maxAdvance, 141);
  const expected = new Map(buds.map(b => [b.prime, b]));
  assert.equal(expected.size, budCount);
  assert.equal(trace.buds.size, budCount);
  const weights = new Set(), splitCounts = new Set();
  for (const [node, { count, prime }] of trace.buds) {
    const entry = expected.get(prime);
    assert.ok(expected.delete(prime));
    assert.equal(count, entry.count);
    assert.equal(entry.birth, trace.nodes[node].birth);
    assert.deepEqual(new Set(entry.sources), new Set(trace.votes[node].map(t => t.label)));
    let sum = 0;
    const steps = [];
    let i = node;
    for (; trace.nodes[i].parent >= 0; i = trace.nodes[i].parent) {
      let step = 0;
      for (const vote of trace.votes[i]) {
        sum += vote.weight;
        step += vote.splitPairs;
      }
      steps.push(step);
    }
    assert.equal(entry.rootScore, state.groups[i][0]);
    weights.add(sum);
    splitCounts.add(count);
    assert.deepEqual(entry.steps, steps.reverse());
    assert.equal(steps.reduce((a, b) => a + b, 0), count);
  }
  assert.equal(expected.size, 0);
  // Undirected attraction totals repeat. Directed split histories still separate every tip.
  assert.equal(weights.size, 1185);
  assert.equal(splitCounts.size, budCount);
  const first = buds.find(b => b.prime === 412893727);
  assert.equal(first.count, 412893684);
  assert.deepEqual(first.sources, [397]);
  assert.equal(buds.find(b => b.prime === 375306677731).count, 375306677723);
});

test('arbitrary node renumbering, reversing voters and removing labels preserve each address', () => {
  const reverse = i => i < 0 ? i : trace.nodes.length - 1 - i;
  const nodes = trace.nodes.toReversed().map(({ parent }) => ({ parent: reverse(parent) }));
  const votes = trace.votes.toReversed().map(row => row.toReversed().map(({ splitPairs }) => ({ splitPairs })));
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

test('a shared successor is rejected even for unequal histories', () => {
  const nodes = [{ parent: -1 }, { parent: 0 }, { parent: 0 }];
  for (const count of [8, 9]) {
    const votes = [[], [{ splitPairs: 8 }], [{ splitPairs: count }]];
    assert.throws(() => budIdentities({ nodes, votes }), /Ambiguous bud prime 11/);
  }
});

test('a large prime emphasizes exactly its own tip and retrieves its original source shares', t => {
  const prime = 375306677731;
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
  assert.doesNotThrow(() => collective.exchange({ note: prime }));
  assert.throws(() => collective.exchange({ note: selected }), RangeError);
  assert.throws(() => collective.exchange({ note: prime - 1 }), RangeError);
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { OrthographicCamera } from 'three';
import { treeField } from '../src/colonization/field.js';
import { drawingGeometry, projectedRenderer } from '../src/colonization/render.js';
import { collisionBridges, spatialTrace } from '../src/colonization/spatial.js';
import { growthTrace, visibleAt } from '../src/colonization/trace.js';

const state = JSON.parse(readFileSync(new URL('../.generated/colony.json', import.meta.url)));
const field = treeField(state);
const history = growthTrace(field);
const trace = spatialTrace(history);

test('every pair of trees joins at its two earliest captures with the shared-zero weight', () => {
  const { nodes, roots, targets } = history;
  const lineage = [], trees = Array.from({ length: roots }, () => []);
  for (const [i, { parent }] of nodes.entries()) {
    lineage[i] = parent < 0 ? i : lineage[parent];
    trees[lineage[i]].push(i);
  }
  // Search the entire reference tree in birth order, without relying on
  // recorded deaths, final voters or the displayed Laplacian coordinates.
  const captures = new Map();
  for (const { eligible: [p], partner, position: [x, y, z], death } of targets) {
    let best, distance = Infinity, ties = 0;
    for (const i of trees[p]) {
      if (best !== undefined && nodes[i].birth > nodes[best].birth) break;
      const [u, v, w] = nodes[i].position;
      const d = Math.hypot(x - u, y - v, z - w);
      if (d > field.kill) continue;
      if (d < distance) { best = i; distance = d; ties = 1; }
      else if (d === distance) ties++;
    }
    assert.equal(ties, 1);
    assert.equal(nodes[best].birth, death);
    captures.set(p + '/' + partner, best);
  }

  // Unpack common row counts bit by bit, independently of the field decoder.
  const { base, bits, data } = state.support, packed = Buffer.from(data, 'base64');
  assert.equal(roots, 58);
  assert.equal(trace.bridges.length, 1653);
  for (const { a, b, birth, weight } of trace.bridges) {
    const p = lineage[a], q = lineage[b];
    assert.notEqual(p, q);
    for (const [i, j, node] of [[p, q, a], [q, p, b]]) {
      const key = i + '/' + state.primes[j][0];
      assert.equal(captures.get(key), node);
      assert.ok(captures.delete(key));
    }
    const hi = Math.max(p, q), slot = hi * (hi - 1) / 2 + Math.min(p, q);
    let common = base;
    for (let k = 0; k < bits; k++) {
      const bit = slot * bits + k;
      common += ((packed[bit >> 3] >> (bit % 8)) & 1) * 2 ** k;
    }
    assert.ok(common >= 2);
    assert.equal(weight, common * (common - 1) / 2);
    assert.equal(birth, Math.max(nodes[a].birth, nodes[b].birth));
  }
  // Every ordered pair is consumed exactly once, so the root graph is complete.
  assert.equal(captures.size, 0);
});

test('reversing roots and targets preserves branch connections', () => {
  const other = treeField(state);
  other.roots.reverse();
  const eligible = other.roots.map((_, i) => [other.roots.length - 1 - i]);
  for (const t of other.attractors.reverse()) t.eligible = eligible[t.eligible[0]];
  function endpoints({ bridges, votes, nodes }) {
    const result = new Map();
    for (const { a, b } of bridges) for (const [i, j] of [[a, b], [b, a]]) {
      const key = votes[i][0].label + '/' + votes[j][0].label;
      result.set(key, [nodes[i].birth, votes[i].map(t => t.partner).sort((x, y) => x - y)]);
    }
    return result;
  }
  assert.deepEqual(endpoints(spatialTrace(growthTrace(other))), endpoints(trace));
});

test('equidistant captures share the pair weight and never depend on insertion order', () => {
  const nodes = [
    { birth: 0, parent: -1, position: [-1, 0, 0] },
    { birth: 0, parent: -1, position: [1, 0, 0] },
    { birth: 1, parent: 0, position: [0, 1, 0] },
    { birth: 1, parent: 0, position: [0, -1, 0] },
  ];
  const targets = [
    { label: 7, partner: 3, weight: 10, eligible: [1], death: 0, position: [1, 0, 0] },
    { label: 3, partner: 7, weight: 10, eligible: [0], death: 1, position: [0, 0, 0] },
  ];
  const pairs = collisionBridges({ nodes, roots: 2, targets });
  assert.deepEqual(pairs, [2, 3].map(b => ({ a: 1, b, weight: 5, birth: 1 })));
});

test('both ends stay welded to their own limb through replay, displacement and reset', t => {
  const draw = drawingGeometry(trace);
  t.after(draw.dispose);
  const { links, edges, points } = draw;
  const flow = { offsets: new Float64Array(3 * trace.nodes.length), version: 0 };
  for (let i = 0; i < flow.offsets.length; i++) flow.offsets[i] = 0.03 * Math.sin(i);
  for (const [time, motion] of [[0], [17.7], [45], [45, flow], [11.5, flow], [45, flow], [45]]) {
    const cut = visibleAt(trace, time);
    draw.update(cut, true, motion);
    const count = trace.bridges.filter(link => link.birth <= time).length;
    assert.equal(links.quads.instanceCount, count);
    assert.equal(points.drawRange.start, trace.roots);
    assert.equal(edges.drawRange.count, 2 * cut.edges);
    for (let i = 0; i < count; i++) {
      const { a, b } = trace.bridges[i];
      for (const [offset, node] of [[6 * i, a], [6 * i + 3, b]]) {
        for (let k = 0; k < 3; k++) {
          assert.equal(links.positions[offset + k],
            edges.attributes.position.array[6 * (node - trace.roots) + 3 + k]);
          assert.ok(Number.isFinite(links.handles[offset + k]));
        }
      }
      assert.ok(links.rgba[8 * i + 3] > 0);
    }
  }
  assert.equal(points.drawRange.count, trace.buds.size);
});

test('source focus and piano highlights follow only the incident connections', t => {
  const plain = drawingGeometry(trace), focused = drawingGeometry(trace, 23);
  t.after(plain.dispose);
  t.after(focused.dispose);
  const cut = visibleAt(trace, trace.duration);
  const alpha = d => d.links.rgba.filter((_, i) => i % 8 === 3);
  plain.update(cut, false);
  focused.update(cut, false);
  const rest = alpha(plain);
  const brighter = d => alpha(d).reduce((n, a, i) => n + Number(a > rest[i]), 0);
  assert.equal(brighter(focused), 57);
  const node = trace.bridges.find(link => trace.buds.has(link.a)).a;
  plain.update(cut, false, undefined, new Map([[node, 1]]));
  const lit = alpha(plain);
  for (const [i, { a, b }] of trace.bridges.entries())
    assert.equal(lit[i] > rest[i], a === node || b === node);
  plain.update(cut, false);
  assert.deepEqual(alpha(plain), rest);
});

test('Canvas draws the same complete links without adding any playable points', t => {
  let curves = 0, dots = 0;
  const ctx = {
    setTransform() {}, clearRect() {}, stroke() {}, beginPath() {}, moveTo() {}, fill() {},
    bezierCurveTo() { curves++; }, arc() { dots++; },
  };
  const renderer = projectedRenderer({ getContext: () => ctx }, trace);
  t.after(renderer.dispose);
  const camera = new OrthographicCamera(-2, 2, 2, -2, 0.1, 10);
  camera.position.z = 3;
  camera.updateMatrixWorld();
  renderer.draw({ width: 600, height: 600, dark: false, ratio: 1 }, camera,
    visibleAt(trace, trace.duration), 150);
  assert.equal(curves, trace.limbs.length + trace.bridges.length);
  assert.equal(dots, trace.buds.size);
});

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

// Two paths with equal-length limbs connected at their tips. A signal
// starting at node 4 moves backwards along its tree and forwards on the link.
function linkedPair() {
  const nodes = [-0.6, 0.6, -0.6, 0.6, -0.6, 0.6].map((x, i) => ({
    parent: i < 2 ? -1 : i - 2, birth: i >> 1, position: [x, (i >> 1) * 0.5 - 0.5, 0],
  }));
  const limbs = nodes.slice(2).map(({ parent, birth, position: end }) =>
    ({ start: nodes[parent].position, end, birth }));
  return {
    nodes, limbs, weightUnit: 1, roots: 2, targets: [], duration: 2,
    votes: [[], [], [], [], [{ color: [1, 0, 0] }], [{ color: [0, 0, 1] }]],
    bridges: [{ a: 4, b: 5, birth: 2, weight: 1 }],
  };
}

test('a colored front travels from each lit tip over its branch and bridge, blends and fades', t => {
  const pair = linkedPair(), cut = visibleAt(pair, 2), drawing = drawingGeometry(pair);
  t.after(drawing.dispose);
  const { edges, links, points } = drawing;
  const strokes = edges.attributes.color.array;
  const active = new Map();
  const rgb = (array, k = 0) => [...array.slice(k, k + 3)];
  const tip = i => rgb(points.attributes.color.array, 3 * (i - 2));
  const bridge = () => [...links.rgba.slice(0, 4), ...links.stops, ...links.rgba.slice(4)];
  for (const dark of [false, true]) {
    const step = (delta, reduced) => drawing.update(cut, dark, undefined, active, undefined, reduced, delta);
    assert.equal(step(0), false);
    const rest = bridge(), grey = strokes.slice(), quiet = tip(5);
    active.set(4, 1);
    assert.equal(step(0.09), true);
    const red = tip(4);
    assert.deepEqual(rgb(strokes, 20), red);
    assert.deepEqual(rgb(strokes, 16), rgb(grey, 16), 'front has not reached parent');
    assert.deepEqual(rgb(bridge()), red);
    assert.deepEqual(bridge().slice(8), rest.slice(8));
    step(0.09);
    const halfway = bridge();
    assert.deepEqual(rgb(halfway, 4), red);
    assert.ok(halfway[11] > rest[11] && halfway[11] < halfway[3]);
    assert.deepEqual(halfway.slice(12), rest.slice(12));
    assert.equal(step(0.18), false);
    assert.deepEqual(rgb(strokes), red);
    assert.deepEqual(rgb(strokes, 8), rgb(grey, 8));
    assert.deepEqual(rgb(bridge(), 16), red);
    assert.deepEqual(tip(5), quiet, 'receiving color never activates a silent tip');
    active.set(5, 1);
    assert.equal(step(0.36), false);
    const blue = tip(5);
    assert.deepEqual(rgb(bridge()), red);
    assert.deepEqual(rgb(bridge(), 16), blue);
    for (let k = 0; k < 3; k++)
      assert.ok(Math.abs(bridge()[8 + k] - (red[k] + blue[k]) / 2) < 1e-6);
    active.clear();
    assert.equal(step(0.1), true);
    assert.ok(bridge()[3] > rest[3] && bridge()[3] < halfway[3]);
    assert.equal(step(0.1), false);
    assert.deepEqual(bridge(), rest);
    assert.deepEqual(strokes, grey);
    active.set(5, 1);
    assert.equal(step(0, true), false);
    assert.deepEqual(rgb(bridge()), blue, 'reduced motion colors the entire link immediately');
    active.clear();
    assert.equal(step(0, true), false);
    assert.deepEqual(bridge(), rest);
  }
});

test('Canvas tints the matching gradient stops and clears every tint on pause', t => {
  const gradients = [];
  const ctx = {
    setTransform() {}, clearRect() { gradients.length = 0; }, stroke() {}, beginPath() {},
    moveTo() {}, fill() {}, bezierCurveTo() {}, arc() {},
    createLinearGradient() {
      const entries = [];
      gradients.push(entries);
      return { addColorStop(at, color) { entries.push([at, color]); } };
    },
  };
  const pair = linkedPair(), active = new Map([[4, 1]]);
  const renderer = projectedRenderer({ getContext: () => ctx }, pair);
  t.after(renderer.dispose);
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.position.z = 3;
  camera.updateMatrixWorld();
  const draw = paused => renderer.draw({ width: 240, height: 240, dark: false, ratio: 1, delta: 0.09 },
    camera, visibleAt(pair, 2), 150, undefined, active, undefined, paused);
  assert.equal(draw(false), true);
  const [bridge, limb] = gradients;
  assert.deepEqual(bridge.map(([offset]) => offset), [0, 0.25, 0.5, 0.75, 1]);
  assert.equal(bridge[0][1], limb[1][1]);
  assert.notEqual(bridge[0][1], bridge[4][1]);
  assert.equal(bridge[2][1], bridge[4][1]);
  active.clear();
  assert.equal(draw(true), false);
  assert.deepEqual(gradients, []);
});

test('opposing fronts produce a dark quarter and a bright center on the same physical link', t => {
  const trace = linkedPair();
  const wave = Float32Array.of(1, 0, 0, 1, -1, 0, 0, -1, 1, 0);
  trace.bridges[0].field = wave;
  for (const id of [4, 5]) trace.votes[id] = [{ color: [1, 0, 0], field: wave }];
  const drawing = drawingGeometry(trace);
  t.after(drawing.dispose);
  const { links, light } = drawing;
  const active = new Map();
  for (const dark of [true, false]) {
    const draw = () => drawing.update(visibleAt(trace, 2), dark, undefined, active);
    draw();
    const grey = links.stops.slice();
    active.set(4, 1);
    draw();
    const alone = links.stops.slice();
    assert.equal(light.lights.get(4).power, 1);
    for (let i = 3; i < 12; i += 4) assert.equal(links.emission[i], 1);
    active.set(5, 1);
    draw();
    // F(1/4) = i, F(3/4) = -i, and F(1/2) = -1 in both directions.
    for (const i of [0, 8]) {
      assert.equal(links.emission[i + 3], 0);
      assert.deepEqual(links.stops.slice(i, i + 4), grey.slice(i, i + 4));
    }
    assert.ok(Math.abs(links.emission[7] - 8 / 5) < 1e-6);
    assert.ok(links.stops[7] > alone[7]);
    assert.ok(links.stops[5] > alone[5], 'the constructive center gains a bright core');
    active.delete(4);
    draw();
    assert.deepEqual(links.stops, alone);
    active.clear();
    draw();
    assert.deepEqual(links.stops, grey);
    assert.ok(links.emission.every(x => x === 0));
  }
});

test('only common RGB components cancel and the zero field follows weighted terminal votes', t => {
  const trace = linkedPair();
  const wave = Float32Array.of(1, 0, 1, 0, 1, 0, -1, 0, -1, 0);
  trace.bridges[0].field = wave;
  trace.votes[4] = [
    { color: [1, 1, 0], weight: 3, field: wave },
    { color: [1, 1, 0], weight: 1, field: wave.map(x => -x) },
  ];
  trace.votes[5] = [{ color: [0, 1, 1], field: wave }];
  const drawing = drawingGeometry(trace);
  t.after(drawing.dispose);
  drawing.update(visibleAt(trace, 2), true, undefined, new Map([[4, 1], [5, 1]]));
  const { emission } = drawing.links;
  assert.equal(drawing.light.lights.get(4).power, 0.4);
  assert.equal(drawing.light.lights.get(5).power, 1);
  assert.deepEqual([...emission.slice(0, 4)], [1, 0, 1, 1]);
  assert.deepEqual([...emission.slice(4, 7)], [0.25, 1, 0.25]);
});

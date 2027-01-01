import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Color, CubicBezierCurve3, OrthographicCamera, Vector3 } from 'three';
import { ambientTint } from '../src/colonization/transfer.js';
import { pointLights } from '../src/colonization/point-lights.js';
import { lightRows, projectLight } from '../src/colonization/zero-light.js';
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

test('source focus and contact highlights follow only the incident connections', t => {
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
  const bridge = () => [...links.rgba];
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
    assert.deepEqual(bridge().slice(4), rest.slice(4));
    assert.equal(links.profiles[0][5], Math.fround(1 / 3));
    assert.deepEqual([...links.profiles[0].slice(6, 10)], rest.slice(4));
    step(0.09);
    const halfway = bridge();
    assert.ok(rgb(links.profiles[0], 6).every((v, i) => Math.abs(v - red[i]) < 1e-7));
    assert.equal(links.profiles[0][10], Math.fround(2 / 3));
    assert.deepEqual([...links.profiles[0].slice(11, 15)], rest.slice(4));
    assert.deepEqual(halfway.slice(4), rest.slice(4));
    assert.equal(step(0.18), false);
    assert.deepEqual(rgb(strokes), red);
    assert.deepEqual(rgb(strokes, 8), rgb(grey, 8));
    assert.deepEqual(rgb(bridge(), 4), red);
    assert.deepEqual(tip(5), quiet, 'receiving color never activates a silent tip');
    active.set(5, 1);
    assert.equal(step(0.36), false);
    const blue = tip(5);
    assert.deepEqual(rgb(bridge()), red);
    assert.deepEqual(rgb(bridge(), 4), blue);
    assert.equal(links.profiles[0].length, 10, 'a plain color gradient only needs its endpoints');
    assert.equal(links.emission[0], undefined);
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

test('zoom fades plain and illuminated connections while buds stay opaque', t => {
  const strokes = [], fills = [];
  const ctx = {
    setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, bezierCurveTo() {}, arc() {},
    fill() { fills.push(this.globalAlpha); },
    stroke() {
      for (const alpha of this.strokeStyle.stops ?? [1]) strokes.push(alpha * this.globalAlpha);
    },
    createLinearGradient() {
      return { stops: [], addColorStop(t, color) { this.stops.push(parseInt(color.slice(-2), 16) / 255); } };
    },
  };
  const pair = linkedPair(), cut = visibleAt(pair, 2);
  const renderer = projectedRenderer({ getContext: () => ctx }, pair);
  t.after(renderer.dispose);
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.position.z = 3;
  camera.updateMatrixWorld();
  for (const active of [new Map(), new Map([[4, 1]])]) {
    const draw = (diskThickness, wireOpacity) => {
      renderer.draw({ width: 240, height: 240, ratio: 1, dark: true, reduced: true, diskThickness, wireOpacity },
        camera, cut, 150, undefined, active);
      assert.deepEqual(fills.splice(0), [1, 1]);
      return strokes.splice(0);
    };
    const original = draw();
    assert.ok(original.length >= 2 && original.some(a => a > 0));
    assert.deepEqual(draw(1, 0.5), original);
    const distant = draw(1, 0.15);
    assert.equal(distant.length, original.length);
    distant.forEach((a, i) => assert.ok(Math.abs(a - original[i] * 0.3) < 1e-7));
    const faded = draw(0.25);
    assert.equal(faded.length, original.length);
    faded.forEach((a, i) => assert.ok(Math.abs(a - original[i] * 0.25) < 1 / 255));
    assert.deepEqual(draw(0), original.map(() => 0));
    assert.deepEqual(draw(1), original);
  }
});

test('Canvas keeps bridges red and neighboring limbs grey at rest and during a light pulse', t => {
  const gradients = [];
  const plain = [];
  const ctx = {
    setTransform() {}, clearRect() { gradients.length = plain.length = 0; }, beginPath() {},
    stroke() {
      assert.equal(this.lineWidth, 0.5, 'plain and illuminated red and grey strokes share one width');
      if (typeof this.strokeStyle === 'string') plain.push(new Color(this.strokeStyle));
    },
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
  const [front, remainder, limb] = gradients;
  assert.deepEqual(front.map(([offset]) => offset), [0, 1]);
  const red = c => c.r > c.g && c.g === c.b;
  const grey = c => c.r === c.g && c.g === c.b;
  const rgb = ([, hex]) => new Color(hex.slice(0, 7));
  assert.ok([...front, ...remainder].map(rgb).every(red));
  assert.ok(limb.map(rgb).every(grey));
  assert.equal(front[0][1].slice(-2), limb[1][1].slice(-2));
  assert.notEqual(front[0][1], front[1][1]);
  assert.equal(front[1][1], remainder[0][1]);
  assert.equal(remainder[0][1], remainder[1][1]);
  active.clear();
  assert.equal(draw(true), false);
  assert.deepEqual(gradients, []);
  assert.ok(red(plain[0]));
  assert.ok(plain.length > 1 && plain.slice(1).every(grey));
});

test('only reached constructive peaks emit, at the shared phases in either direction', t => {
  const trace = linkedPair();
  const heights = [0.375, 13, 41.5, 68];
  const bytes = projectLight({
    primes: [2, 3], counts: [4, 4], heights, offsets: [0, 2, 4, 6, 8],
    picks: [0, 1, 0, 1, 0, 1, 0, 1],
  });
  const [field] = lightRows([[2], [3]], Buffer.from(bytes).toString('base64'));
  trace.bridges[0].field = field;
  const k = field.knots;
  const maxima = [];
  for (let j = 3; j < k.length - 3; j += 3) {
    const q = k[j + 1];
    if (q > 0 && q > k[j - 2] && q > k[j + 4]) maxima.push([k[j], 2 * q / (1 + q)]);
  }
  assert.ok(maxima.length > 1);
  const drawing = drawingGeometry(trace);
  t.after(drawing.dispose);
  const { links } = drawing;
  const active = new Map();
  const lamps = () => links.emission[0];
  for (const dark of [true, false]) {
    const draw = (delta = 0.36) =>
      drawing.update(visibleAt(trace, 2), dark, undefined, active, undefined, false, delta);
    draw();
    active.set(4, 1);
    draw(0.09);
    assert.equal(lamps()?.length || 0, 6 * maxima.filter(([d]) => d < 1 / 3).length);
    draw();
    assert.equal(lamps().length, 6 * maxima.length);
    for (const [i, [position, power]] of maxima.entries()) {
      assert.equal(lamps()[6 * i], position);
      assert.ok(Math.abs(lamps()[6 * i + 4] - power) < 1e-6);
    }
    const alone = lamps().slice();
    active.clear();
    draw(0.1);
    assert.ok(lamps()[4] < alone[4]);
    draw(0.1);
    assert.equal(lamps(), undefined);
    assert.equal(links.phases[0], undefined);
    assert.equal(links.profiles[0], undefined);
    active.set(5, 1);
    draw();
    assert.equal(lamps().length, alone.length);
    for (const [i, [d, power]] of maxima.toReversed().entries()) {
      assert.equal(lamps()[6 * i], Math.fround(1 - d));
      assert.ok(Math.abs(lamps()[6 * i + 4] - power) < 1e-5);
    }
    active.clear();
    draw();
  }
});

// A symmetric pair of peaks arrives in opposite phase. A third, shared
// maximum reinforces at the center. Valleys and the endpoints stay dark.
function opposingField() {
  return {
    source: Float32Array.of(1, 0),
    bandwidth: 10,
    flanks: Float32Array.of(0, 0, 0.1, 0.28, 0, 0, 0.4, 0.6, 0, 0, 0.72, 0.9, 0, 0),
    knots: Float32Array.of(0, -1, 0, 0.1875, 1, 0, 0.375, -1, 0, 0.5, 1, 0,
      0.625, -1, 0, 0.8125, 1, Math.PI, 1, -1, 0),
  };
}

test('a second front on a shared limb reuses the steady bridge until its palette changes', t => {
  const trace = linkedPair(), field = opposingField();
  trace.bridges[0].field = trace.votes[4][0].field = field;
  const end = [-0.2, 0.3, 0];
  trace.nodes.push({ parent: 2, birth: 2, position: end });
  trace.limbs.push({ start: trace.nodes[2].position, birth: 2, end });
  trace.votes.push([{ color: [0, 1, 0], field }]);
  const drawing = drawingGeometry(trace), fresh = drawingGeometry(trace);
  t.after(drawing.dispose);
  t.after(fresh.dispose);
  const cut = visibleAt(trace, 2), active = new Map([[4, 1]]);
  drawing.update(cut, true, undefined, active);
  const profile = drawing.links.profiles[0], original = drawing.edges.attributes.color.array.slice();
  active.set(6, 0.5);
  drawing.update(cut, true, undefined, active);
  assert.equal(drawing.links.profiles[0], profile);
  assert.notDeepEqual(drawing.edges.attributes.color.array.slice(0, 8), original.slice(0, 8));
  drawing.update(cut, false, undefined, active);
  fresh.update(cut, false, undefined, active);
  assert.notEqual(drawing.links.profiles[0], profile);
  assert.deepEqual(drawing.links.profiles[0], fresh.links.profiles[0]);
  assert.deepEqual(drawing.edges.attributes.color.array, fresh.edges.attributes.color.array);
});

test('bud phase preserves the signed vote sum through changes of power and hue', t => {
  const trace = linkedPair(), field = opposingField();
  const vote = (weight, x, y) => ({
    color: [0, 0, 1], weight, field: { ...field, source: Float32Array.of(x, y) },
  });
  trace.votes[4] = [vote(3, -1, 0), vote(1, 0, 4)];
  trace.votes[5] = [vote(1, -1, 2), vote(1, 1, -2)];
  const drawing = drawingGeometry(trace);
  t.after(drawing.dispose);
  const cut = visibleAt(trace, 2);
  drawing.update(cut, true);
  const [bud, cancelled] = drawing.light.emitters.filter(Boolean);
  assert.deepEqual(bud.phase, [-0.6, 0.8]);
  assert.deepEqual(cancelled.phase, [0, 0]);
  assert.equal(cancelled.power, 0);
  const hue = bud.color.clone(), steady = bud.power;
  drawing.update(cut, false, undefined, new Map([[4, 1], [5, 1]]));
  assert.ok(bud.power > steady);
  assert.ok(!bud.color.equals(hue));
  assert.deepEqual(bud.phase, [-0.6, 0.8]);
  assert.deepEqual(cancelled.phase, [0, 0]);
  assert.equal(cancelled.power, 0);
});

test('bridge lamps retain each channel’s complex phase after opposing fronts combine', t => {
  const trace = linkedPair(), field = opposingField();
  field.knots[17] = Math.PI / 2;
  trace.bridges[0].field = field;
  trace.votes[4] = [{ color: [1, 1, 0], field }];
  trace.votes[5] = [{ color: [0, 1, 1], field }];
  const drawing = drawingGeometry(trace);
  t.after(drawing.dispose);
  const { links } = drawing;
  const draw = active => drawing.update(visibleAt(trace, 2), true, undefined, new Map(active));
  draw([[4, 1]]);
  assert.deepEqual([...links.phases[0].slice(0, 6)], [1, 0, 1, 0, 0, 0]);
  draw([[4, 1], [5, 0.25]]);
  const [phase] = links.phases;
  assert.ok(phase instanceof Float64Array);
  assert.equal(phase.length, links.emission[0].length);
  // Only green receives both fronts. The right front has half amplitude.
  const x = Math.cos(field.knots[17]), y = Math.sin(field.knots[17]);
  const left = Math.hypot(1 + x / 2, y / 2), right = Math.hypot(x + 0.5, y);
  const expected = [
    1, 0, (1 + x / 2) / left, y / 2 / left, x, y,
    1, 0, 1, 0, 1, 0,
    x, y, (x + 0.5) / right, y / right, 1, 0,
  ];
  assert.equal(phase.length, expected.length);
  for (const [i, value] of expected.entries()) assert.ok(Math.abs(phase[i] - value) < 1e-12);
  draw([]);
  assert.equal(links.emission[0], undefined);
  assert.equal(links.phases[0], undefined);
  draw([[5, 1]]);
  assert.deepEqual([...links.phases[0].slice(12)], [0, 0, 1, 0, 1, 0]);
});

test('orbiting a steady wave masks and restores the branch and bridge without changing its peaks', t => {
  const trace = linkedPair();
  trace.bridges[0].field = opposingField();
  const drawing = drawingGeometry(trace);
  t.after(drawing.dispose);
  const { links, edges } = drawing;
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  const active = new Map([[4, 1]]);
  const draw = (x, y) => {
    camera.position.set(x, y, 2);
    camera.updateMatrixWorld();
    drawing.projection.frame(200, 200, camera, 236, undefined, 13);
    drawing.update(visibleAt(trace, 2), true, undefined, active);
  };
  const tinted = rgba => rgba.some((r, j) => j % 4 === 0 && (r !== rgba[j + 1] || r !== rgba[j + 2]));
  const spans = () => links.spans.attributes.color.data.array.slice(0, links.spans.instanceCount * 8);
  draw(-0.6, 0.5);
  assert.ok(tinted(edges.attributes.color.array));
  const peaks = links.emission[0].slice();
  const center = new Vector3().fromBufferAttribute(links.spans.attributes.branchStart, 3);
  draw(center.x, center.y);
  assert.ok(tinted(spans()));
  assert.ok(!tinted(edges.attributes.color.array));
  draw(0, 0);
  assert.ok(!tinted(spans()));
  assert.ok(!tinted(edges.attributes.color.array));
  draw(center.x, center.y);
  assert.ok(tinted(spans()));
  draw(-0.6, 0.5);
  assert.ok(tinted(edges.attributes.color.array));
  assert.deepEqual(links.emission[0], peaks);
});

test('a peak radius follows its half-prominence crossings on the moving cubic', t => {
  const trace = linkedPair(), field = opposingField();
  trace.bridges[0].field = field;
  const drawing = drawingGeometry(trace);
  t.after(drawing.dispose);
  const { links } = drawing;
  const draw = (source, flow) => {
    drawing.update(visibleAt(trace, 2), true, flow, new Map([[source, 1]]));
    const { branchStart, control1, control2, branchEnd } = links.quads.attributes;
    const curve = new CubicBezierCurve3(...[branchStart, control1, control2, branchEnd]
      .map(attr => new Vector3().fromBufferAttribute(attr, 0)));
    const radii = [];
    for (let i = 0; i < 3; i++) {
      const j = source === 4 ? i : 2 - i;
      const at = d => curve.getPoint(source === 4 ? d : 1 - d);
      const a = at(field.flanks[4 * j + 2]), b = at(field.flanks[4 * j + 3]);
      const radius = links.emission[0][6 * i + 5];
      assert.ok(Math.abs(radius - a.distanceTo(b) / 2) < 1e-7);
      radii.push(radius);
    }
    return radii;
  };
  const widths = draw(4);
  const offsets = new Float64Array(trace.nodes.length * 3);
  offsets[3 * 4 + 2] = 0.5;
  assert.notDeepEqual(draw(4, { version: 1, offsets }), widths);
  draw(5);
});

test('all spectral buds cast light before contact, without triggering fronts or changing hit geometry', t => {
  const trace = linkedPair(), field = opposingField();
  trace.bridges[0].field = field;
  trace.votes[4] = [{ weight: 1, color: [1, 0, 0], field }];
  trace.votes[5] = [
    { weight: 1, color: [0, 0, 1], field },
    { weight: 3, color: [0, 0, 1], field: { ...field, bandwidth: 20 } },
  ];
  const drawing = drawingGeometry(trace), lamps = pointLights();
  t.after(() => { lamps.dispose(); drawing.dispose(); });
  const { points, light, edges, links } = drawing;
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  const draw = (time, active = new Map()) => {
    drawing.update(visibleAt(trace, time), true, undefined, active);
    lamps.update(drawing, true, 400, 400, camera);
    return lamps.group.children.filter(o => o.isPointLight && o.visible && o.userData.slot >= 0);
  };
  assert.equal(draw(1).length, 0);
  const initial = drawing.contrast;
  assert.ok(initial > 0 && initial < 1);
  const [red, blue] = draw(2);
  const rest = drawing.contrast;
  assert.ok(rest > initial && rest < 1);
  assert.equal(light.lights.size, 0);
  assert.equal(links.emission[0], undefined);
  assert.equal(drawing.casts.size, 2);
  const a = light.emitters[red.userData.slot], b = light.emitters[blue.userData.slot];
  assert.equal(a.radius, 1 / 10);
  assert.equal(b.radius, 1 / Math.sqrt((100 + 3 * 400) / 4));
  assert.ok(Math.abs(red.intensity - blue.intensity) < 1e-12, 'equal power over unequal areas');
  const steady = red.intensity;
  const size = points.attributes.diameter.array.slice();
  const ink = edges.attributes.color.array.slice();
  draw(2, new Map([[4, 1]]));
  assert.ok(red.intensity > steady);
  assert.ok(drawing.contrast > rest && drawing.contrast < 1);
  assert.ok(links.emission[0].length > 0);
  draw(2);
  assert.equal(drawing.contrast, rest);
  assert.equal(red.intensity, steady);
  assert.deepEqual(edges.attributes.color.array, ink, 'repainting does not accumulate radiance');
  assert.deepEqual(points.attributes.diameter.array, size);
  assert.equal(draw(0).length, 0);
  assert.equal(drawing.contrast, initial, 'rewind restores the same light as before the first bud');
  assert.equal(drawing.casts.size, 0);
});

test('buds, joints, bridges and moving fronts read the same world-space ambient field', t => {
  const trace = linkedPair(), field = opposingField();
  trace.bridges[0].field = field;
  for (const id of [4, 5]) trace.votes[id] = [{ color: [1, 0, 0], field }];
  const drawing = drawingGeometry(trace), lamps = pointLights();
  t.after(() => { lamps.dispose(); drawing.dispose(); });
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  const { points, quads, links } = drawing;
  const offsets = new Float64Array(3 * trace.nodes.length);
  offsets[3 * 5 + 2] = 0.5;
  for (const active of [false, true]) {
    drawing.update(visibleAt(trace, 2), true, active ? { offsets } : undefined,
      active ? new Map([[4, 1]]) : undefined);
    lamps.update(drawing, true, 400, 400, camera);
    const { sample } = lamps.ambient.userData;
    const contrast = ({ x, y, z }) => {
      const e = sample(x, y, z);
      return Math.sqrt((0.18 + e) / (1 + e));
    };
    for (let i = 2; i <= 3; i++) {
      const tip = quads.attributes.ambientEnd.getX(i);
      const at = new Vector3().fromBufferAttribute(points.attributes.position, i);
      const rgb = lamps.ambient.userData.sampleRGB(at.x, at.y, at.z, []);
      ambientTint(rgb, 0);
      for (let c = 0; c < 3; c++) assert.ok(Math.abs(points.attributes.ambient.array[3 * i + c] - rgb[c]) < 1e-6);
      assert.equal(quads.attributes.ambientStart.getX(i), quads.attributes.ambientEnd.getX(i - 2));
      assert.ok(Math.abs(tip - contrast(at)) < 1e-7);
    }
    const mesh = active ? links.spans : links.quads;
    assert.ok(mesh.instanceCount);
    const { branchStart, control1, control2, branchEnd, ambientStart } = mesh.attributes;
    const { array, stride } = ambientStart.data;
    const samples = stride / 4;
    assert.ok(samples > 2);
    for (let i = 0; i < mesh.instanceCount; i++) {
      const curve = new CubicBezierCurve3(...[branchStart, control1, control2, branchEnd]
        .map(attr => new Vector3().fromBufferAttribute(attr, i)));
      for (let k = 0; k < samples; k++) {
        const at = curve.getPoint(k / (samples - 1)), offset = i * stride + 4 * k;
        assert.ok(Math.abs(array[offset] - contrast(at)) < 1e-7);
        const rgb = lamps.ambient.userData.sampleRGB(at.x, at.y, at.z, []);
        ambientTint(rgb, 0);
        for (let c = 0; c < 3; c++) assert.ok(Math.abs(array[offset + c + 1] - rgb[c]) < 1e-6);
      }
    }
  }
});

test('opposing waves suppress both outer peaks and reinforce the central light', t => {
  const trace = linkedPair(), field = opposingField();
  trace.bridges[0].field = field;
  for (const id of [4, 5]) trace.votes[id] = [{ color: [1, 0, 0], field }];
  const drawing = drawingGeometry(trace);
  t.after(drawing.dispose);
  const { links, light } = drawing;
  const draw = active => drawing.update(visibleAt(trace, 2), true, undefined, new Map(active));
  draw([[4, 1]]);
  assert.equal(light.lights.get(4).power, 1);
  assert.equal(links.emission[0].length, 18);
  const alone = links.profiles[0].slice();
  draw([[4, 1], [5, 1]]);
  const powers = [...links.emission[0].filter((_, i) => i % 6 === 4)];
  assert.ok(powers.filter(p => p > 1e-12).length === 1);
  assert.ok(Math.abs(Math.max(...powers) - 8 / 5) < 1e-6);
  assert.ok(links.profiles[0][19] > alone[19]);
  assert.ok(links.profiles[0][9] < alone[9]);
});

test('only common RGB components cancel and the zero field follows weighted terminal votes', t => {
  const trace = linkedPair(), field = opposingField();
  trace.bridges[0].field = field;
  trace.votes[4] = [
    { color: [1, 1, 0], weight: 3, field },
    { color: [1, 1, 0], weight: 1, field: { ...field, source: Float32Array.of(-1, 0) } },
  ];
  trace.votes[5] = [{ color: [0, 1, 1], field }];
  const drawing = drawingGeometry(trace);
  t.after(drawing.dispose);
  drawing.update(visibleAt(trace, 2), true, undefined, new Map([[4, 1], [5, 1]]));
  const [emission] = drawing.links.emission;
  assert.equal(drawing.light.lights.get(4).power, 0.4);
  assert.equal(drawing.light.lights.get(5).power, 1);
  assert.equal(emission[1], 1);
  assert.ok(emission[2] < 1e-12);
  assert.equal(emission[3], 1);
  assert.deepEqual([...emission.slice(7, 10)], [0.25, 1, 0.25]);
});

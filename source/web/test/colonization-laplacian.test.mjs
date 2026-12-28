import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Vector3 } from 'three';
import { certifySpatialSeparation } from './colonization-laplacian-certificate.mjs';
import { orbit } from '../src/colonization/camera.js';
import { treeField } from '../src/colonization/field.js';
import { collisionFrame } from '../src/colonization/laplacian.js';
import { budPositions, spatialTrace } from '../src/colonization/spatial.js';
import { drawingGeometry } from '../src/colonization/render.js';
import { growthTrace, visibleAt } from '../src/colonization/trace.js';

const read = file => JSON.parse(readFileSync(new URL('../.generated/' + file, import.meta.url)));
const history = growthTrace(treeField(read('colony.json')));
const trace = spatialTrace(history);
const catalog = read('bud-primes.json');
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-11, x + ' differs from ' + y);

test('integer enclosures certify simple modes and pairwise distinct exact positions', () => {
  certifySpatialSeparation(trace, catalog);
});

test('the three lowest positive modes satisfy the normalized collision equations', () => {
  const { coordinates, values, moments, residuals } = collisionFrame(history.targets);
  const d = new Map(), product = new Map();
  for (const { label, weight } of history.targets) d.set(label, (d.get(label) ?? 0) + weight);
  for (const [p, point] of coordinates) product.set(p, [...point]);
  for (const { label: p, partner: q, weight } of history.targets) {
    for (let k = 0; k < 3; k++)
      product.get(p)[k] -= weight * coordinates.get(q)[k] / Math.sqrt(d.get(p)) / Math.sqrt(d.get(q));
  }
  assert.equal(coordinates.size, 58);
  // Independently reproduced with a dense symmetric eigensolve.
  [0, 1.013907824764573, 1.014088817596600, 1.014227152965118, 1.014470144622231]
    .forEach((value, i) => near(value, values[i]));
  const total = [...d.values()].reduce((a, b) => a + b);
  for (let k = 0; k < 3; k++) {
    let cube = 0, zero = 0;
    const dot = [0, 0, 0];
    for (const [p, v] of coordinates) {
      near(product.get(p)[k], v[k] * values[k + 1]);
      cube += v[k] ** 3;
      zero += v[k] * Math.sqrt(d.get(p) / total);
      for (let j = 0; j < 3; j++) dot[j] += v[k] * v[j];
    }
    near(zero, 0);
    dot.forEach((x, j) => near(x, Number(j === k)));
    near(moments[k], cube);
    assert.ok(cube > 0 && residuals[k] < 1e-11);
  }
});

test('renaming primes and reversing nodes, contacts and voters leaves the same positions', () => {
  const rename = ({ label, partner, splitPairs, weight }) => ({
    label: -label, partner: -partner, splitPairs, weight,
  });
  const { coordinates } = collisionFrame(history.targets.toReversed().map(rename));
  const reverse = i => i < 0 ? i : history.nodes.length - 1 - i;
  // Deliberately omit reference positions, colors, births and addresses.
  const nodes = history.nodes.toReversed().map(({ parent }) => ({ parent: reverse(parent) }));
  const votes = history.votes.toReversed().map(row => row.toReversed().map(rename));
  const tips = new Set([...trace.buds.keys()].toReversed().map(reverse));
  const points = budPositions({ nodes, votes }, tips, coordinates);
  assert.equal(points.size, catalog.budCount);
  for (const [i, point] of points) point.forEach((x, k) => near(x, trace.nodes[reverse(i)].position[k]));
});

test('the published rest positions are distinct and every internal joint is harmonic', () => {
  const { roots, nodes, limbs, buds, positions } = trace;
  assert.equal(positions.size, catalog.buds.length);
  assert.ok(catalog.laplacian.minDistance > 0.00118);
  assert.equal(catalog.laplacian.octants.reduce((a, b) => a + b), catalog.budCount);
  assert.ok(catalog.laplacian.octants.every(n => n > 0));
  const packed = new Set();
  for (const { prime, position } of catalog.buds) {
    position.forEach((x, j) => near(x, positions.get(prime)[j]));
    packed.add(position.map(Math.fround).join(','));
  }
  assert.equal(packed.size, buds.size);
  const balance = nodes.map(() => [0, 0, 0]);
  for (let i = roots; i < nodes.length; i++) {
    const { start, end, control1, control2 } = limbs[i - roots];
    const { parent } = nodes[i];
    assert.equal(start, nodes[parent].position);
    assert.equal(end, nodes[i].position);
    if (buds.has(i)) assert.deepEqual(end, positions.get(buds.get(i).prime));
    assert.ok(Math.hypot(...control1) < 1 && Math.hypot(...control2) < 1);
    assert.ok(Math.hypot(...end.map((x, k) => x - control2[k])) > 0);
    for (let k = 0; k < 3; k++) {
      balance[i][k] += start[k] - end[k];
      balance[parent][k] += end[k] - start[k];
      if (parent >= roots) near(control1[k] - start[k], start[k] - limbs[parent - roots].control2[k]);
    }
  }
  for (let i = roots; i < nodes.length; i++) if (!buds.has(i)) balance[i].forEach(x => near(x, 0));
});

test('an individual address opens with its mature tip in the center', () => {
  // Check both ends of the address range and an interior tip.
  const addresses = [...trace.positions.keys()].sort((a, b) => a - b);
  for (const prime of [addresses[0], addresses[Math.floor(addresses.length / 2)], addresses.at(-1)]) {
    const life = new AbortController(), focus = trace.positions.get(prime);
    const tick = orbit(new EventTarget(), life.signal, () => {}, trace.duration, { focus });
    const { camera, time, angularVelocity, scale } = tick({ width: 390, height: 740, delta: 0, reduced: false });
    assert.equal(time, trace.duration);
    near(Math.hypot(...angularVelocity), 0);
    const { x, y } = new Vector3(...focus).project(camera);
    near(Math.hypot(x, y), 0);
    const drawing = drawingGeometry(trace, prime);
    drawing.projection.frame(390, 740, camera, scale);
    drawing.update(visibleAt(trace, time), false);
    const node = drawing.projection.pick(195, 370);
    assert.equal(trace.buds.get(node).prime, prime);
    drawing.dispose();
    life.abort();
  }
});

test('asymmetric graphs and unresolved eigenspaces have no arbitrary frame', () => {
  const contacts = [];
  for (let p = 1; p <= 6; p++) for (let q = 1; q <= 6; q++)
    if (p !== q) contacts.push({ label: p, partner: q, weight: 1 });
  assert.throws(() => collisionFrame(contacts), /Ambiguous collision eigenspace/);
  assert.throws(() => collisionFrame(contacts.slice(1)), /Asymmetric/);
  const path = contacts.filter(t => Math.abs(t.label - t.partner) === 1);
  assert.throws(() => collisionFrame(path), /Ambiguous collision orientation/);
});

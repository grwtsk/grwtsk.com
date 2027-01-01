import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { referenceDiameter, referenceMass, referenceTime, referenceViscosity } from '../src/colonization/dynamics.js';
import { treeField } from '../src/colonization/field.js';
import { createMutualGravity } from '../src/colonization/mutual-gravity.js';
import { branchSignals } from '../src/colonization/signals.js';
import { spatialTrace } from '../src/colonization/spatial.js';
import { growthTrace } from '../src/colonization/trace.js';

const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-12, x + ' differs from ' + y);

test('the isolated pair follows the softened radial law across the fluid box boundary', () => {
  const solve = createMutualGravity(2, 3, 0.2);
  const centers = [-1.2, 0.1, 0.3, 1.2, 0.1, 0.3], mass = [5, 2];
  const a = solve(centers, mass, 2, new Float64Array(6));
  const g = 3 * 2.4 / (2.4 ** 2 + 0.2 ** 2) ** 1.5;
  near(a[0], 2 * g);
  near(a[3], -5 * g);
  for (const k of [1, 2, 4, 5]) near(a[k], 0);
  // No reaction survives when the second bud disappears on replay.
  solve(centers, mass, 1, a);
  assert.deepEqual([...a.slice(0, 3)], [0, 0, 0]);
  createMutualGravity(2, 0, 0.2)(centers, mass, 2, a);
  assert.ok(a.every(x => x === 0));
});

test('small systems rotate freely and are insensitive to translation or a change of origin', () => {
  const solve = createMutualGravity(3, 1, 0.03);
  const p = [0.3, -0.8, 0.1, -0.1, 0.3, 0.6, -0.4, 0.5, -0.2], m = [7, 3, 5];
  const apply = x => solve(x, m, 3, new Float64Array(9));
  const rotate = a => {
    const b = [];
    for (let i = 0; i < a.length; i += 3)
      b.push(a[i + 2], 0.6 * a[i] - 0.8 * a[i + 1], 0.8 * a[i] + 0.6 * a[i + 1]);
    return b;
  };
  const expected = rotate(apply(p));
  const result = apply(rotate(p).map((x, i) => x + [0.3, 1.1, -4][i % 3]));
  result.forEach((x, i) => near(x, expected[i]));
});

test('coincident and partially revealed clouds give finite reproducible accelerations', () => {
  const n = 64, a = new Float64Array(3 * n), p = a.slice(), m = new Float64Array(n).fill(0.1);
  const solve = createMutualGravity(n, 1, 0.04);
  solve(p, m, n, a);
  assert.ok(a.every(x => x === 0));
  // Many singleton branches stress the bound on tree storage.
  for (let i = 0; i < n; i++) p[3 * i] = 4 ** -i;
  const first = solve(p, m, n, a).slice();
  assert.ok(first[0] < 0 && first.every(Number.isFinite));
  solve(p, m, 11, a);
  assert.deepEqual(solve(p, m, n, a), first);
  assert.throws(() => solve(p, m, n + 1, a), RangeError);
});

test('the live cloud agrees with direct summation and exchanges torque without gaining net spin', () => {
  const state = JSON.parse(readFileSync(new URL('../.generated/colony.json', import.meta.url)));
  const trace = spatialTrace(growthTrace(treeField(state))), signals = branchSignals(trace);
  const buds = [...trace.buds.keys()].sort((a, b) => a - b);
  const m = Float64Array.from(buds, i => referenceMass * signals[i].weight / trace.weightUnit);
  const p = Float64Array.from(buds.flatMap(i => trace.nodes[i].position));
  const eps2 = (referenceDiameter / 2) ** 2 + referenceViscosity * referenceTime;
  const solve = createMutualGravity(m.length, 1, Math.sqrt(eps2));
  const a = solve(p, m, m.length, new Float64Array(p.length));
  const force = [0, 0, 0], torque = [0, 0, 0];
  let scale = 0, error = 0, local = 0;
  for (let i = 0; i < m.length; i++) {
    const q = 3 * i, exact = [0, 0, 0];
    for (let j = 0; j < m.length; j++) {
      const x = p[3 * j] - p[q], y = p[3 * j + 1] - p[q + 1], z = p[3 * j + 2] - p[q + 2];
      const d2 = x * x + y * y + z * z + eps2;
      const f = m[j] / (d2 * Math.sqrt(d2));
      exact[0] += f * x;
      exact[1] += f * y;
      exact[2] += f * z;
    }
    for (let k = 0; k < 3; k++) {
      const u = q + (k + 1) % 3, v = q + (k + 2) % 3;
      const t = m[i] * (p[u] * a[v] - p[v] * a[u]);
      force[k] += m[i] * a[q + k];
      torque[k] += t;
      local += Math.abs(t);
      scale += exact[k] ** 2;
      error += (a[q + k] - exact[k]) ** 2;
    }
  }
  assert.ok(Math.sqrt(error / scale) < 0.025);
  assert.ok(local > 0.1);
  near(Math.hypot(...force), 0);
  near(Math.hypot(...torque), 0);
});

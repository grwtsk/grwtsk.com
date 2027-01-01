import assert from 'node:assert/strict';
import test from 'node:test';
import { rotationFlow } from '../src/colonization/flow.js';
import { createFluid } from '../src/colonization/fluid.js';
import { referenceViscosity } from '../src/colonization/dynamics.js';

// Crowding one periodic seam forces the face-load limit to subdivide a
// frame. Outliers on both sides probe the wrapped gather/scatter stencil.
function cloud(curved) {
  const root = [0, -0.5, 0];
  const tips = Array.from({ length: 164 }, (_, i) => [
    i % 17 ? 1.25 + Math.sin(i) * 0.04 : -1.25 - i / 15,
    Math.sin(i * 2) * 0.03 + 0.08, Math.cos(i * 5) * 0.04 - 0.08,
  ]);
  // Include a chain and a fork to exercise both junction sweeps.
  const nodes = [root, [0.3, -0.4, 0], [0.9, -0.2, 0], ...tips].map((position, i) =>
    ({ position, parent: i < 3 ? i - 1 : 1 + i % 2, birth: Math.min(i, 3) }));
  const limbs = nodes.slice(1).map(({ position, parent, birth }) =>
    ({ start: nodes[parent].position, end: position, birth }));
  const votes = [[], [], [], ...tips.map((_, i) => [{ weight: i % 5 + 1 }])];
  return { nodes, limbs, roots: 1, votes, weightUnit: 3, quantizedMass: curved || undefined };
}

for (const curved of [false, true]) {
  test('batched bud exchange matches scalar drag, contact and drift on a ' + (curved ? 'curved' : 'flat') + ' grid', () => {
    const trace = cloud(curved);
    let commits = 0;
    function setup(useBatch) {
      const fluid = createFluid({ gravityStrength: 1, viscosity: referenceViscosity });
      const factory = fluid.exchange;
      fluid.exchange = capacity => {
        const exchange = factory(capacity);
        if (!useBatch) exchange.grid = null;
        else {
          const commit = exchange.grid.commit;
          exchange.grid.commit = (dt, delta) => { commits++; commit(dt, delta); };
        }
        return exchange;
      };
      return { fluid, flow: rotationFlow(trace, { freeFall: true, gravityStrength: 1, fluid }) };
    }
    const a = setup(true), b = setup(false);
    const partial = { complete: 31, edges: 40, growth: 0.4 };
    for (const cut of [undefined, partial, partial, undefined, undefined]) {
      for (const { flow } of [a, b]) {
        flow.advance(1 / 60, undefined, cut);
        flow.opticalField(cut);
      }
      assert.ok(commits > 1, 'load-limited batch must run multiple times on first frame');
      assert.deepEqual(a.flow.offsets, b.flow.offsets);
      assert.equal(a.flow.slip, b.flow.slip);
      assert.deepEqual(a.fluid.diagnostics(), b.fluid.diagnostics());
      if (cut) { a.flow.stop(); b.flow.stop(); }
    }
  });
}

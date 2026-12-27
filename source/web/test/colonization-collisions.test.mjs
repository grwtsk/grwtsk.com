import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { selectBank } from '../src/colonization/bank.js';
import { collisionGraph } from '../src/colonization/collisions.js';
import { projectBank } from '../src/colonization/compile.js';
import { treeField } from '../src/colonization/field.js';

function palette(width, rows) {
  const graph = collisionGraph(width);
  for (const row of rows) graph.record(row);
  return graph.colors();
}

test('shared zero pairs give ties identical hues and ignore singleton and unused columns', () => {
  // Three pairs at each of 0 and 1, one at 2. Concentrations are 10/16,
  // 10/16 and 2/4. The two independent centered ranks agree in this case.
  const rows = [[0, 1, 2], [0, 1, 2], [0, 1]];
  const tied = { mass: 3, hue: 0.125 };
  const expected = [tied, tied, { mass: 1, hue: 0.625 }];
  assert.deepEqual(palette(3, rows), expected);
  const empty = { mass: 0, hue: null };
  assert.deepEqual(palette(5, [[0, 1, 2, 3], ...rows.slice(1)]), [...expected, empty, empty]);
  assert.deepEqual(palette(2, [[0], [0], [1], [1]]), Array(2).fill({ mass: 1, hue: null }));
  assert.throws(() => palette(2, [[0, 0]]), /Duplicate/);
  assert.throws(() => palette(2, [[0, 2]]), /Invalid column/);
});

test('rewiring shared collisions changes hue even if every prime has four selections', () => {
  // Repeat each edge twice. In a cycle all columns share equally with
  // two neighbors. Reconnect two edges to leave 0 and 1 one partner each.
  const cycle = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0]];
  const split = [[0, 1], [1, 0], [2, 3], [3, 4], [4, 5], [5, 2]];
  assert.deepEqual(palette(6, cycle.concat(cycle)), Array(6).fill({ mass: 6, hue: null }));
  const colors = palette(6, split.concat(split));
  assert.deepEqual(colors, Array.from({ length: 6 }, (_, i) => ({ mass: 6, hue: i < 2 ? 0.25 : 0.75 })));
});

test('sharing a single zero with another prime does not create a shared pair', () => {
  // 0 and 1 have one shared pair, 3 and 4 have three, all concentrated
  // on a single partner. 2 shares only single zeros with its neighbors.
  const rows = [[0, 1], [0, 1], [0, 2], [1, 2], [3, 4], [3, 4], [3, 4], [2, 5]];
  const partner = { mass: 3, hue: 0.25 };
  assert.deepEqual(palette(6, rows), [
    partner, partner, { mass: 3, hue: 0.75 }, partner, partner, { mass: 0, hue: null },
  ]);
});

test('column, row and within-row permutations preserve all collision colors', () => {
  const rows = [[4, 2, 3], [0, 4, 1], [0, 1, 4], [2, 1, 0], [0, 3, 2], [3, 4, 1], [4, 3, 0]];
  const rename = [4, 2, 3, 1, 0];
  const permuted = rows.toReversed().map(row => row.toReversed().map(i => rename[i]));
  const changed = palette(5, permuted);
  assert.deepEqual(rename.map(i => changed[i]), palette(5, rows));
});

test('the compiled palette follows incidence through relabeling, projection and resampling', () => {
  const data = readFileSync(new URL('../public/spectrum/freq-00.bin', import.meta.url));
  const bank = selectBank([data.subarray(0, 512 * 3)], { limit: 97 });
  const { primes, counts, sums, picks } = bank;
  const colors = state => new Map(treeField(state).attractors.map(t => [t.label, t.color]));
  const original = projectBank(bank, { samples: 1800 });
  const expected = colors(original);
  assert.equal(expected.size, primes.length);
  assert.ok(original.roots.length < bank.heights.length);
  assert.ok(new Set([...expected.values()].map(c => c.hue)).size > 10);
  const reversed = projectBank({
    ...bank, primes: primes.toReversed(), counts: counts.toReversed(), sums: sums.toReversed(),
    picks: picks.map(i => primes.length - 1 - i),
  }, { samples: 2600 });
  assert.deepEqual(colors(reversed), expected);
  const renamed = colors(projectBank({ ...bank, primes: primes.toReversed() }));
  assert.deepEqual(primes.toReversed().map(p => renamed.get(p)), primes.map(p => expected.get(p)));
});

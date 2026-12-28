import { pairSlot } from './space.js';

// A row contributes one occurrence of every pair it selects. Subtract
// that occurrence to count the OTHER zeros in each pair's collision set.
// Equal maxima share a root, even when different pairs attain the maximum.
export function collisionGroups(support, rows, width) {
  const groups = new Map();
  for (const row of rows) {
    if (!row.length) throw new RangeError('Empty zero selection');
    let score = 0;
    for (let i = 1; i < row.length; i++) {
      for (let j = 0; j < i; j++)
        score = Math.max(score, support[pairSlot(row[i], row[j])] - 1);
    }
    let group = groups.get(score);
    if (!group) {
      group = { score, size: 0, columns: new Set() };
      if (width) group.counts = new Uint32Array(width);
      groups.set(score, group);
    }
    group.size++;
    for (let j = 0; j < row.length; j++) {
      group.columns.add(row[j]);
      if (group.counts) group.counts[row[j]]++;
    }
  }
  return [...groups.values()].sort((a, b) => a.score - b.score);
}

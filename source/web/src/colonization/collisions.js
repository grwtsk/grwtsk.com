import { countLinks, pairsOf } from './space.js';

// Fix one scale for the presentation, using every prime with collisions.
// An empty or constant channel needs no stretch.
export function channelRanges(colors) {
  const ranges = [[1, 0], [1, 0], [1, 0]];
  for (const rgb of colors) {
    const total = rgb[0] + rgb[1] + rgb[2];
    if (!total) continue;
    for (let c = 0; c < 3; c++) {
      const share = rgb[c] / total;
      ranges[c][0] = Math.min(ranges[c][0], share);
      ranges[c][1] = Math.max(ranges[c][1], share);
    }
  }
  return ranges.map(([lo, hi]) => lo < hi ? [lo, hi] : [0, 1]);
}

// Each pair of zeros contributes one unit at every prime it shares.
// This direct version also handles the variable-width rows of custom fields.
export function collisionColors(width, rows) {
  const result = Array.from({ length: width }, () => [0, 0, 0]);
  const previous = [];
  for (const row of rows) {
    const seen = new Set();
    for (const p of row) {
      if (!Number.isInteger(p) || p < 0 || p >= width) throw new RangeError('Invalid column');
      if (seen.has(p)) throw new RangeError('Duplicate point in a frame');
      seen.add(p);
    }
    for (const other of previous) {
      const common = seen.intersection(other);
      const channel = Math.min(common.size, 3) - 1;
      for (const p of common) result[p][channel]++;
    }
    previous.push(seen);
  }
  return result;
}

// A fixed stride is convenient for small reference fixtures. The production
// bank stores every row, with its own start and end, in the same flat array.
function boundaries(width, picks, offsets) {
  if (Number.isInteger(offsets)) {
    const stride = offsets;
    if (stride < 1 || stride > width || picks.length % stride)
      throw new RangeError('Invalid selection width');
    return Uint32Array.from({ length: 1 + picks.length / stride }, (_, i) => i * stride);
  }
  if (!(offsets instanceof Uint32Array) || offsets[0] !== 0 || offsets.at(-1) !== picks.length)
    throw new RangeError('Invalid row offsets');
  for (let i = 1; i < offsets.length; i++) {
    const size = offsets[i] - offsets[i - 1];
    if (size < 1 || size > width) throw new RangeError('Invalid selection width');
  }
  return offsets;
}

export function bankColors(width, picks, offsets) {
  return bankCollisions(width, picks, offsets).colors;
}

export function bankCollisions(width, picks, layout) {
  const offsets = boundaries(width, picks, layout);
  if (width > 168) {
    function* rows() {
      for (let i = 1; i < offsets.length; i++) yield picks.subarray(offsets[i - 1], offsets[i]);
    }
    return { colors: collisionColors(width, rows()), support: countLinks(width, rows()) };
  }

  const choose = [null, Uint32Array.from({ length: width + 1 }, (_, i) => i)];
  for (let k = 2; k <= 4; k++)
    choose[k] = choose[k - 1].map((v, n) => v * (n - k + 1) / k);
  const [, , two, three, four] = choose;
  const singles = new Uint32Array(width), pairs = new Uint32Array(two[width]);
  const triples = new Uint32Array(three[width]);
  const m2 = new Float64Array(width), m3 = new Float64Array(width);
  const sorted = new Uint8Array(picks.length), large = new Uint32Array(offsets.length - 1);
  let size = 0;
  for (let r = 0; r + 1 < offsets.length; r++) {
    const start = offsets[r], end = offsets[r + 1];
    // Sorting is only for indexing subsets and detecting repeated rows.
    for (let i = start; i < end; i++) {
      const p = picks[i];
      if (!Number.isInteger(p) || p < 0 || p >= width) throw new RangeError('Invalid column');
      let j = i;
      while (j > start && sorted[j - 1] > p) { sorted[j] = sorted[j - 1]; j--; }
      if (j > start && sorted[j - 1] === p) throw new RangeError('Duplicate point in a frame');
      sorted[j] = p;
    }
    // Each earlier occurrence of a subset forms one new pair with this row.
    for (let i = start; i < end; i++) {
      const a = sorted[i];
      singles[a]++;
      for (let j = i + 1; j < end; j++) {
        const b = sorted[j], ab = a + two[b], n2 = pairs[ab]++;
        m2[a] += n2; m2[b] += n2;
        for (let k = j + 1; k < end; k++) {
          const c = sorted[k], n3 = triples[ab + three[c]]++;
          m3[a] += n3; m3[b] += n3; m3[c] += n3;
        }
      }
    }
    if (end - start >= 4) large[size++] = r;
  }

  // A pair with t common primes contributes t-1 to m2 and C(t-1,2)
  // to m3 at each shared prime. For t >= 4 reduce these to 2 and 1,
  // the same contributions as a triple. The raw support stays exact.
  if (size > 1) correctOverlaps(sorted, offsets, large.subarray(0, size), choose, m2, m3);
  const colors = Array.from(singles, (n, p) => {
    const blue = m3[p], green = m2[p] - 2 * blue;
    return [n ? pairsOf(n) - green - blue : 0, green, blue];
  });
  return { colors, support: pairs };
}

function correctOverlaps(data, ends, ids, [, , two, three, four], m2, m3) {
  const common = new Uint8Array(m2.length);
  function correct(i, j, mass, key = -1) {
    let a = ends[i], b = ends[j], t = 0;
    while (a < ends[i + 1] && b < ends[j + 1]) {
      if (data[a] < data[b]) a++;
      else if (data[a] > data[b]) b++;
      else {
        common[t++] = data[a++];
        b++;
        // Only the first four members of this intersection own the pair.
        // The choice of owner has no effect on which members get counted.
        if (t === 4 && key >= 0 &&
            common[0] + two[common[1]] + three[common[2]] + four[common[3]] !== key) return;
      }
    }
    if (t < 4) return;
    for (let k = 0; k < t; k++) {
      m2[common[k]] -= mass * (t - 3);
      m3[common[k]] -= mass * (two[t - 1] - 1);
    }
  }

  // Aggregate identical large selections before indexing. Even if one
  // set occurs millions of times, it needs just one internal correction.
  function compare(i, j) {
    let a = ends[i], b = ends[j];
    const delta = (ends[i + 1] - a) - (ends[j + 1] - b);
    if (delta) return delta;
    while (a < ends[i + 1]) {
      const d = data[a++] - data[b++];
      if (d) return d;
    }
    return 0;
  }
  ids.sort(compare);
  const counts = new Uint32Array(ids.length);
  let unique = 0, entries = 0;
  for (let i = 0; i < ids.length;) {
    const r = ids[i];
    let end = i + 1;
    while (end < ids.length && !compare(r, ids[end])) end++;
    if (end - i > 1) correct(r, r, pairsOf(end - i));
    ids[unique] = r;
    counts[unique++] = end - i;
    entries += four[ends[r + 1] - ends[r]];
    i = end;
  }
  // Small dense inputs can be cheaper to compare directly.
  if (entries >= pairsOf(unique)) {
    for (let i = 0; i < unique; i++) for (let j = 0; j < i; j++)
      correct(ids[i], ids[j], counts[i] * counts[j]);
    return;
  }

  // Encode (quadruple, row) exactly, then compare only rows sharing a
  // quadruple. No subset of order five or above needs its own table.
  if (!Number.isSafeInteger(four[m2.length] * unique))
    throw new RangeError('Inexact quadruple index');
  const postings = new Float64Array(entries);
  let at = 0;
  for (let r = 0; r < unique; r++) {
    const end = ends[ids[r] + 1];
    for (let i = ends[ids[r]]; i < end - 3; i++)
      for (let j = i + 1; j < end - 2; j++)
        for (let k = j + 1; k < end - 1; k++) {
          const abc = data[i] + two[data[j]] + three[data[k]];
          for (let l = k + 1; l < end; l++) postings[at++] = (abc + four[data[l]]) * unique + r;
        }
  }
  postings.sort();
  for (let start = 0; start < entries;) {
    const key = Math.floor(postings[start] / unique), base = key * unique;
    let end = start + 1;
    while (end < entries && postings[end] < base + unique) {
      const i = postings[end] - base;
      for (let k = start; k < end; k++) {
        const j = postings[k] - base;
        correct(ids[i], ids[j], counts[i] * counts[j], key);
      }
      end++;
    }
    start = end;
  }
}

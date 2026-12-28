import { pairsOf } from './space.js';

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
  if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(pairsOf(width)) ||
      picks.length > 0xffff_ffff)
    throw new RangeError('Invalid collision dimensions');
  const offsets = boundaries(width, picks, layout);
  const two = Float64Array.from({ length: width + 1 }, (_, n) => pairsOf(n));
  const three = two.map((v, n) => v * (n - 2) / 3);
  if (!Number.isSafeInteger(three[width])) throw new RangeError('Inexact triple index');
  const singles = new Uint32Array(width), pairs = new Uint32Array(two[width]);
  // Index only observed triples when the dense table would be larger
  // than the entire selection stream. Both paths use the same subset rank.
  const triples = three[width] <= picks.length ? new Uint32Array(three[width]) : null;
  const sparse = triples ? null : new Map();
  const m2 = new Float64Array(width), m3 = new Float64Array(width);
  const Columns = width <= 256 ? Uint8Array : width <= 65536 ? Uint16Array : Uint32Array;
  const sorted = new Columns(picks.length), large = new Uint32Array(offsets.length - 1);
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
          const c = sorted[k], abc = ab + three[c];
          const n3 = triples ? triples[abc]++ : (sparse.get(abc) ?? 0);
          if (sparse) sparse.set(abc, n3 + 1);
          m3[a] += n3; m3[b] += n3; m3[c] += n3;
        }
      }
    }
    if (end - start >= 4) large[size++] = r;
  }

  // A pair with t common primes contributes t-1 to m2 and C(t-1,2)
  // to m3 at each shared prime. For t >= 4 reduce these to 2 and 1,
  // the same contributions as a triple. The raw support stays exact.
  if (m2.some(n => !Number.isSafeInteger(n)) || m3.some(n => !Number.isSafeInteger(n)) ||
      singles.some(n => !Number.isSafeInteger(pairsOf(n))))
    throw new RangeError('Inexact collision count');
  if (size > 1) correctOverlaps(sorted, offsets, large.subarray(0, size), two, three, m2, m3);
  const colors = Array.from(singles, (n, p) => {
    const blue = m3[p], green = m2[p] - 2 * blue;
    return [n ? pairsOf(n) - green - blue : 0, green, blue];
  });
  return { colors, support: pairs };
}

function correctOverlaps(data, ends, ids, two, three, m2, m3) {
  const common = new data.constructor(m2.length);
  function correct(i, j, mass, ab = -1, cd = -1) {
    let a = ends[i], b = ends[j], t = 0;
    while (a < ends[i + 1] && b < ends[j + 1]) {
      if (data[a] < data[b]) a++;
      else if (data[a] > data[b]) b++;
      else {
        common[t++] = data[a++];
        b++;
        // Only the first four members of this intersection own the pair.
        // The choice of owner has no effect on which members get counted.
        if (t === 4 && ab >= 0 &&
            (common[0] + two[common[1]] !== ab || common[2] + two[common[3]] !== cd)) return;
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
    const length = ends[r + 1] - ends[r];
    entries += three[length] * (length - 3) / 4;
    i = end;
  }
  // Dense inputs can be cheaper to compare directly. Use the same
  // exact comparison if an index would exceed the numeric representation.
  const slots = two[m2.length];
  if (entries >= pairsOf(unique) || !Number.isSafeInteger(slots * unique)) {
    for (let i = 0; i < unique; i++) for (let j = 0; j < i; j++)
      correct(ids[i], ids[j], counts[i] * counts[j]);
    return;
  }

  // For a < b < c < d, bucket by (c,d) and encode just ((a,b),row).
  // This avoids forming a fourth-order rank times the row count. A
  // third element at offset k has C(k,2) possible preceding pairs.
  const cursor = new Float64Array(slots);
  for (let r = 0; r < unique; r++) {
    const start = ends[ids[r]], end = ends[ids[r] + 1];
    for (let k = start + 2; k < end - 1; k++)
      for (let l = k + 1; l < end; l++)
        cursor[data[k] + two[data[l]]] += two[k - start];
  }
  let at = 0;
  for (let cd = 0; cd < slots; cd++) {
    const length = cursor[cd];
    cursor[cd] = at;
    at += length;
  }
  const postings = new Float64Array(entries);
  for (let r = 0; r < unique; r++) {
    const end = ends[ids[r] + 1];
    for (let i = ends[ids[r]]; i < end - 3; i++)
      for (let j = i + 1; j < end - 2; j++) {
        const code = (data[i] + two[data[j]]) * unique + r;
        for (let k = j + 1; k < end - 1; k++)
          for (let l = k + 1; l < end; l++)
            postings[cursor[data[k] + two[data[l]]]++] = code;
      }
  }
  const masked = m2.length <= 64 ?
    maskCorrections(data, ends, ids.subarray(0, unique), counts, two, m2, m3) : null;
  let start = 0;
  for (let cd = 0; cd < slots; cd++) {
    const limit = cursor[cd];
    if (limit - start > 1) postings.subarray(start, limit).sort();
    while (start < limit) {
      const ab = Math.floor(postings[start] / unique), base = ab * unique;
      let end = start + 1;
      while (end < limit && postings[end] < base + unique) end++;
      if (masked) {
        if (end > start + 1) masked(postings, start, end, ab, cd);
      } else for (let r = start + 1; r < end; r++) {
        const i = postings[r] - base;
        for (let k = start; k < r; k++) {
          const j = postings[k] - base;
          correct(ids[i], ids[j], counts[i] * counts[j], ab, cd);
        }
      }
      start = end;
    }
  }
}

// Up to 64 columns fit into two 32-bit words per selection.
// The first four common columns still own the entire correction. Process
// them once per bucket and enumerate only additional common columns.
function maskCorrections(data, ends, ids, counts, two, m2, m3) {
  const low = new Int32Array(ids.length), high = new Int32Array(ids.length);
  for (let r = 0; r < ids.length; r++) {
    for (let i = ends[ids[r]]; i < ends[ids[r] + 1]; i++) {
      const p = data[i];
      if (p < 32) low[r] |= 1 << p;
      else high[r] |= 1 << (p - 32);
    }
  }
  const first = new Uint8Array(two[m2.length]), second = new Uint8Array(first.length);
  for (let b = 1; b < m2.length; b++) for (let a = 0; a < b; a++) {
    first[a + two[b]] = a;
    second[a + two[b]] = b;
  }
  // Each posting stores two residual masks and its multiplicity, which
  // fits in a signed word since all pair counts are safe integers.
  const row = new Int32Array(3 * ids.length), common = new Uint8Array(m2.length);
  return function correctBucket(postings, start, end, ab, cd) {
    const bucket = [first[ab], second[ab], first[cd], second[cd]];
    const d = second[cd];
    let lo = 0, hi = 0;
    for (const p of bucket) {
      if (p < 32) lo |= 1 << p;
      else hi |= 1 << (p - 32);
    }
    // Removing the four bucket bits leaves the extra columns. An
    // intersection below d means an earlier quadruple owns this pair.
    const belowLo = d < 32 ? (1 << d) - 1 : -1;
    const belowHi = d < 32 ? 0 : (1 << (d - 32)) - 1;
    const base = ab * ids.length;
    let sum2 = 0, sum3 = 0;
    for (let i = start, used = 0; i < end; i++) {
      const index = postings[i] - base, n = counts[index];
      const l = low[index] ^ lo, h = high[index] ^ hi;
      for (let k = 0; k < used; k += 3) {
        let x = row[k] & l, y = row[k + 1] & h;
        if ((x & belowLo) | (y & belowHi)) continue;
        const mass = n * row[k + 2];
        if (!(x | y)) {
          sum2 += mass;
          sum3 += 2 * mass;
          continue;
        }
        let t = 4;
        for (; x; x &= x - 1) common[t++] = 31 - Math.clz32(x & -x);
        for (; y; y &= y - 1) common[t++] = 63 - Math.clz32(y & -y);
        const u = mass * (t - 3), v = mass * (two[t - 1] - 1);
        sum2 += u;
        sum3 += v;
        for (let j = 4; j < t; j++) {
          m2[common[j]] -= u;
          m3[common[j]] -= v;
        }
      }
      row[used++] = l;
      row[used++] = h;
      row[used++] = n;
    }
    for (const p of bucket) {
      m2[p] -= sum2;
      m3[p] -= sum3;
    }
  };
}

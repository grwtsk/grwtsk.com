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

// For the full bank, count shared subsets instead of visiting all pairs of
// rows. Columns within a row are sorted only to give each subset one address.
// C(n,k) for k <= 4 fits in a 32-bit index for the bank's 168 columns.
export function bankColors(width, picks, count) {
  return bankCollisions(width, picks, count).colors;
}

export function bankCollisions(width, picks, count) {
  if (!Number.isInteger(count) || count < 1 || count > width || picks.length % count)
    throw new RangeError('Invalid selection width');
  if (count > 5 || width > 168) {
    function* rows() {
      for (let i = 0; i < picks.length; i += count) yield picks.subarray(i, i + count);
    }
    return { colors: collisionColors(width, rows()), support: countLinks(width, rows()) };
  }

  const choose = [null, Uint32Array.from({ length: width + 1 }, (_, i) => i)];
  for (let k = 2; k <= 4; k++) {
    choose[k] = choose[k - 1].map((v, n) => v * (n - k + 1) / k);
  }
  const [, , two, three, four] = choose;
  const singles = new Uint32Array(width);
  const pairs = new Uint32Array(pairsOf(width));
  const triples = new Uint32Array(count >= 3 ? three[width] : 0);
  const quads = new Uint32Array(count >= 4 ? four[width] : 0);
  const full = new Float64Array(count === 5 ? picks.length / count : 0);
  const m1 = new Float64Array(width), m2 = new Float64Array(width);
  const m3 = new Float64Array(width), m4 = new Float64Array(width), m5 = new Float64Array(width);

  // Each earlier occurrence of a subset forms one new zero pair with
  // the current row. Add it to every member's corresponding moment.
  const row = new Uint8Array(count);
  for (let start = 0; start < picks.length; start += count) {
    for (let i = 0; i < count; i++) {
      const p = picks[start + i];
      if (p >= width) throw new RangeError('Invalid column');
      let j = i;
      while (j && row[j - 1] > p) { row[j] = row[j - 1]; j--; }
      if (j && row[j - 1] === p) throw new RangeError('Duplicate point in a frame');
      row[j] = p;
    }
    for (let i = 0; i < count; i++) {
      const a = row[i];
      m1[a] += singles[a]++;
      for (let j = i + 1; j < count; j++) {
        const b = row[j], ab = a + two[b], n2 = pairs[ab]++;
        m2[a] += n2; m2[b] += n2;
        for (let k = j + 1; k < count; k++) {
          const c = row[k], abc = ab + three[c], n3 = triples[abc]++;
          m3[a] += n3; m3[b] += n3; m3[c] += n3;
          for (let l = k + 1; l < count; l++) {
            const d = row[l], n4 = quads[abc + four[d]]++;
            m4[a] += n4; m4[b] += n4; m4[c] += n4; m4[d] += n4;
          }
        }
      }
    }
    // The full tuple needs only 40 exact bits. Keep one code per row,
    // avoiding a counter for every possible five-element subset.
    if (count === 5)
      full[start / count] = (((row[0] * 256 + row[1]) * 256 + row[2]) * 256 + row[3]) * 256 + row[4];
  }
  full.sort();
  for (let i = 0; i < full.length;) {
    let code = full[i], end = i + 1;
    while (end < full.length && full[end] === code) end++;
    const n = end - i;
    if (n > 1) {
      for (let k = 0; k < 5; k++) {
        m5[code % 256] += n * (n - 1) / 2;
        code = Math.floor(code / 256);
      }
    }
    i = end;
  }

  // A pair sharing p and t other primes appears C(t,k-1) times in mk[p].
  // Binomial inversion recovers exactly zero, one, and two or more others.
  const colors = Array.from(m1, (total, p) => {
    const red = total - m2[p] + m3[p] - m4[p] + m5[p];
    const green = m2[p] - 2 * m3[p] + 3 * m4[p] - 4 * m5[p];
    return [red, green, total - red - green];
  });
  return { colors, support: pairs };
}

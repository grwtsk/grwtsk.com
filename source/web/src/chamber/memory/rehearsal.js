export function createRehearsal(chamber) {
  // Separate records for 16 directional combinations at two displacements.
  // Evaluate whole-system excess, the most stressed path and the envelope
  // of the reflected sound. The dry voices are identical in both copies.

  const records = Array.from(
    {
      length: 32,
    },
    () => ({
      n: 0,
      score: 0,
      detail: 1,
      loss: 0,
    }),
  );
  let cursor = 0,
    last = null;
  function judge({ before, after, reference, variant }) {
    const sum = (a) => a.reduce((s, x) => s + x, 0);
    const a = sum(before) / 4,
      b = sum(after) / 4,
      high = Math.max(...before),
      peak = Math.max(...after);
    const improvement = Math.tanh((6 * (a - b + 0.9 * (high - peak))) / (0.14 + a + high));
    const penalty = Math.max(0, ...after.map((x, i) => x - before[i]));
    // Compare the same 18 ms windows in dB, keeping attacks and contrast.
    const db = (x) => 10 * Math.log10(0.000025 + x);
    const ref = reference.map(db),
      alt = variant.map(db);
    const n = ref.length;
    if (n < 3 || sum(reference) < 0.00001 * n) return null;
    const center = sum(ref) / n,
      other = sum(alt) / n;
    let contour = 0,
      accents = 0;
    for (let j = 0; j < n; j++) {
      contour += Math.abs(ref[j] - center - alt[j] + other);
      if (j) accents += Math.abs(Math.max(0, ref[j] - ref[j - 1]) - Math.max(0, alt[j] - alt[j - 1]));
    }
    const loss = (0.55 * contour) / n + (0.3 * accents) / (n - 1) + 0.15 * Math.abs(center - other);
    const detail = Math.exp(-loss / 4);
    const score = chamber.windowProfile.clamp(
      Math.min(Math.abs(center - other) > 3 || detail < 0.68 ? -0.1 : 1, improvement * detail) -
        1.3 * Math.max(0, 0.94 - detail) -
        Math.min(0.65, 3 * penalty),
      -1,
      1,
    );
    return {
      score,
      detail,
      loss,
    };
  }
  function record(t) {
    if (!chamber.time.running || !chamber.acoustics.roomOn || !chamber.skin.enabled) return;
    cursor = (t.index + 1) % 32;
    const result = judge(t);
    if (!result || !Number.isFinite(result.score)) return;
    const r = records[t.id],
      alpha = 1 / Math.min(8, ++r.n);
    for (const k of ['score', 'detail', 'loss']) r[k] += alpha * (result[k] - r[k]);
    last = {
      id: t.id,
      ...result,
    };
  }
  function values() {
    return records.map((r) => (1 - Math.exp(-r.n / 2.4)) * r.score);
  }
  function credit(table, a, b, c, d) {
    const low = Math.min(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d));
    if (low < 0.01) return 0;
    const id = +(a > 0) + 2 * (b > 0) + 4 * (c > 0) + 8 * (d > 0);
    const mean = (Math.abs(a) + Math.abs(b) + Math.abs(c) + Math.abs(d)) / 4;
    const weight = chamber.windowProfile.clamp((mean - 0.3) / 0.32, 0, 1);
    return (chamber.time.blend(table[id], table[id + 16], weight) * Math.min(1, low / 0.3) * low) / mean;
  }
  function save() {
    return [cursor, ...records.map((r) => [r.n, r.score, r.detail, r.loss])];
  }
  function restore(data) {
    if (
      !Array.isArray(data) ||
      data.length !== 33 ||
      !Number.isInteger(data[0]) ||
      data[0] < 0 ||
      data[0] > 31
    )
      return;
    if (
      !data
        .slice(1)
        .every(
          (r) =>
            Array.isArray(r) &&
            r.length === 4 &&
            r.every(Number.isFinite) &&
            Number.isSafeInteger(r[0]) &&
            r[0] >= 0 &&
            r[0] < 1e10 &&
            Math.abs(r[1]) <= 1 &&
            r[2] >= 0 &&
            r[2] <= 1 &&
            r[3] >= 0 &&
            r[3] < 200,
        )
    )
      return;
    cursor = data[0];
    data.slice(1).forEach(([n, score, detail, loss], i) =>
      Object.assign(records[i], {
        n,
        score,
        detail,
        loss,
      }),
    );
  }
  return {
    record,
    judge,
    values,
    credit,
    save,
    restore,
    get cursor() {
      return cursor;
    },
    get last() {
      return last;
    },
  };
}

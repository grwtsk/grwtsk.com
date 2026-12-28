// Preserve the prime identities of a chord, even when two primes share
// a piano key. Each gesture has unit mass regardless of the size of the bud.
export function primeShares(votes) {
  const shares = new Map();
  let total = 0;
  for (const { label, weight = 1 } of votes) {
    if (!Number.isSafeInteger(label) || label < 2 || !(weight > 0)) continue;
    shares.set(label, (shares.get(label) ?? 0) + weight);
    total += weight;
  }
  for (const [p, w] of shares) shares.set(p, w / total);
  return shares;
}

function overlap(a, b) {
  if (!a || !b) return 0;
  let sum = 0;
  for (const [p, w] of a) sum += Math.min(w, b.get(p) ?? 0);
  return sum;
}

// Store completed human transitions only. Generated notes can query
// the same motifs without becoming evidence that the player chose them.
export function primeMemory(targets) {
  const links = new Map(), history = [];
  for (const { label, partner, weight } of targets) {
    if (partner == null) continue;
    if (!links.has(label)) links.set(label, new Map());
    links.get(label).set(partner, weight);
  }
  for (const row of links.values()) {
    const sum = [...row.values()].reduce((a, b) => a + b, 0);
    for (const [p, w] of row) row.set(p, w / sum);
  }
  let last, tempo = 1;

  function observe(chord, time) {
    const gap = time - last?.time;
    const previous = gap >= 0 && gap <= 8 ? last : undefined;
    if (previous) {
      const interval = Math.min(4, Math.max(0.25, gap));
      tempo += (interval - tempo) * (history.length ? 0.35 : 1);
      history.push({ before: previous.before, from: previous.chord, to: chord, interval });
      if (history.length > 64) history.shift();
    }
    last = { before: previous?.chord, chord, time };
    return last.before;
  }

  function predict(chord, before) {
    const estimates = new Map();
    function add(row, weight, interval) {
      for (const [label, share] of row) {
        const w = weight * share;
        let estimate = estimates.get(label);
        if (!estimate) estimates.set(label, estimate = { mass: 0, interval: 0 });
        estimate.mass += w;
        estimate.interval += w * interval;
      }
    }
    // One unit of evidence from the actual directed collision table.
    for (const [p, w] of chord) if (links.has(p)) add(links.get(p), w, tempo);
    for (let i = history.length - 1; i >= 0; i--) {
      const row = history[i], match = overlap(chord, row.from);
      if (!match) continue;
      const decay = 2 ** ((i + 1 - history.length) / 16);
      add(row.to, match * decay * (1 + 3 * overlap(before, row.before)), row.interval);
    }
    if (!estimates.size) add(chord, 1, tempo);
    for (const e of estimates.values()) e.interval /= e.mass;
    return estimates;
  }
  return { observe, predict, breakPhrase() { last = undefined; } };
}

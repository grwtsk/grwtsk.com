// A collision at p is an unordered pair of rows containing p.
export const pairsOf = n => n * (n - 1) / 2;

// Strictly triangular storage for common selection counts. The slot is
// only a lookup address. Both directions use the very same entry.
export function pairSlot(i, j) {
  return i > j ? pairsOf(i) + j : pairsOf(j) + i;
}

export function countLinks(width, rows) {
  const support = new Uint32Array(pairsOf(width));
  for (const row of rows) {
    for (let i = 0; i < row.length; i++)
      for (let j = 0; j < i; j++) support[pairSlot(row[i], row[j])]++;
  }
  return support;
}

// Fold only geometric and collision data into the reduction order, so
// relabeling columns cannot even change floating-point accumulation.
function compareContacts(a, b) {
  for (let c = 0; c < 3; c++) {
    const delta = a.position[c] - b.position[c];
    if (delta) return delta;
  }
  return a.weight - b.weight || a.color[0] - b.color[0] ||
    a.color[1] - b.color[1] || a.color[2] - b.color[2];
}

export function collisionTargets(primes, support) {
  if (support.length !== pairsOf(primes.length)) throw new RangeError('Invalid pair table');
  const points = [];
  for (const [i, [label, m, color]] of primes.entries()) {
    const mass = pairsOf(m);
    if (!mass) continue;
    const start = points.length;
    for (let j = 0; j < primes.length; j++) {
      if (i === j) continue;
      const common = support[pairSlot(i, j)];
      if (common < 2) continue;
      const [partner, n, other] = primes[j];
      if (common > Math.min(m, n)) throw new RangeError('Invalid shared selection count');
      const partnerMass = pairsOf(n), shared = pairsOf(common);
      // Horizontal displacement compares two independent shares in the
      // collision simplex. Vertical position is the Jaccard similarity
      // between the sets of zero pairs colliding at the two endpoints.
      const position = [
        color[1] / mass - other[1] / partnerMass,
        shared / (mass + partnerMass - shared),
        color[2] / mass - other[2] / partnerMass,
      ];
      // Exactly one of two zeros colliding at the source also chose its
      // partner. The two sides are disjoint, so each pair is counted once.
      const splitPairs = common * (m - common);
      const reverseSplitPairs = common * (n - common);
      points.push({ label, partner, position, weight: shared, color, splitPairs, reverseSplitPairs });
    }
    if (start === points.length)
      points.push({ label, partner: null, position: [0, 0, 0], weight: mass, color });
  }

  if (!points.length) return points;
  points.sort(compareContacts);
  // Opposite contacts cancel exactly on x and z. A constant coordinate
  // stays zero even for a fully symmetric graph.
  for (let c = 0; c < 3; c++) {
    const value = points[0].position[c];
    const constant = points.every(t => t.position[c] === value);
    const mean = constant ? value : c === 1
      ? points.reduce((sum, t) => sum + t.position[c], 0) / points.length : 0;
    const variance = points.reduce((sum, t) => sum + (t.position[c] - mean) ** 2, 0) / points.length;
    const scale = Math.sqrt(variance) || 1;
    for (const { position } of points) position[c] = (position[c] - mean) / scale;
  }
  // Smooth radial compactification into the open unit ball.
  for (const point of points) {
    const length = Math.hypot(1, ...point.position);
    point.position = point.position.map(x => x / length);
  }
  return points;
}

// Every node in the ball can respond to a contact.
export const influence = 2;

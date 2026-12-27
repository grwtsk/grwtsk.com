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
      points.push({ label, partner, position, weight: shared, color });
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

function relativeLevel(level, { minLevel, meanLevel, maxLevel }) {
  if (level === meanLevel) return 0;
  return (level - meanLevel) / (level < meanLevel ? meanLevel - minLevel : maxLevel - meanLevel);
}

// This term vanishes at the two poles and the mean. Its slope has magnitude
// at most one, so a coefficient of magnitude below one preserves order.
const correction = t => Math.abs(t) * (1 - Math.abs(t));

export function sourceAxis(levels) {
  if (!levels.length) throw new RangeError('Expected at least one source');
  // Keep every row, including repetitions. Sum integer masses exactly and
  // accumulate the two normalized moments in a reproducible order.
  const sorted = Float64Array.from(levels).sort();
  let total = 0n;
  for (const level of sorted) total += BigInt(level);
  const n = BigInt(sorted.length);
  const meanLevel = Number(total / n) + Number(total % n) / sorted.length;
  const axis = { minLevel: sorted[0], meanLevel, maxLevel: sorted.at(-1), balance: 0 };
  let sum = 0, area = 0, lostSum = 0, lostArea = 0;
  for (const level of sorted) {
    const t = relativeLevel(level, axis);
    const term = t - lostSum, next = sum + term;
    lostSum = (next - sum) - term;
    sum = next;
    const adjustment = correction(t) - lostArea, updated = area + adjustment;
    lostArea = (updated - area) - adjustment;
    area = updated;
  }
  if (Math.abs(sum) < area) axis.balance = sum / area;
  axis.origin = longitudeOrigin(sorted, axis);
  return axis;
}

export function sourceY(level, axis) {
  const t = relativeLevel(level, axis);
  return t - axis.balance * correction(t);
}

// Each unit of collision mass advances longitude by the golden angle.
// Phase uses the integer level directly and never a prime or row index.
const turn = (3 - Math.sqrt(5)) / 2;
const phase = (level, axis) => 2 * Math.PI * (((level - axis.minLevel) * turn) % 1);

// Keep every latitude fixed. The weighted geometric median of the unit
// directions makes the sum of their recentered unit vectors, each weighted
// by its parallel's radius, zero. Newton steps solve these two equations.
// A singular or unbalanceable small field keeps its original longitudes.
function longitudeOrigin(levels, axis) {
  const rows = new Float64Array(3 * levels.length);
  let size = 0;
  for (const level of levels) {
    const y = sourceY(level, axis);
    if (Math.abs(y) === 1) continue;
    const angle = phase(level, axis);
    rows[size++] = Math.cos(angle);
    rows[size++] = Math.sin(angle);
    rows[size++] = Math.sqrt(1 - y * y);
  }
  let a = 0, b = 0;
  for (let step = 0; step < 12; step++) {
    let x = 0, z = 0, xx = 0, xz = 0, zz = 0;
    for (let i = 0; i < size; i += 3) {
      const dx = rows[i] - a, dz = rows[i + 1] - b;
      const square = dx * dx + dz * dz;
      const weight = rows[i + 2] / Math.sqrt(square);
      x += weight * dx;
      z += weight * dz;
      xx += weight * dz * dz / square;
      xz -= weight * dx * dz / square;
      zz += weight * dx * dx / square;
    }
    if (Math.hypot(x, z) <= levels.length * 1e-14) return [a, b];
    const det = xx * zz - xz * xz;
    if (!(det > 0)) break;
    a += (zz * x - xz * z) / det;
    b += (xx * z - xz * x) / det;
    if (!(a * a + b * b < 1)) break;
  }
  return [0, 0];
}

export function sourcePosition(level, axis) {
  if (axis.minLevel === axis.maxLevel) return [0, 0, 0];
  const y = sourceY(level, axis);
  if (Math.abs(y) === 1) return [0, y, 0];
  const angle = phase(level, axis);
  const x = Math.cos(angle) - axis.origin[0], z = Math.sin(angle) - axis.origin[1];
  const scale = Math.sqrt((1 - y * y) / (x * x + z * z));
  return [x * scale, y, z * scale];
}

// Every eligible branch in the unit ball can respond to a contact.
export const influence = 2;

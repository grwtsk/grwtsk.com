// Symmetric Jacobi rotations. Keep the orthonormal eigenvectors as rows.
// The whole spectrum is small enough to check the gap beyond the last
// displayed mode as well as the gaps between the displayed modes.
function diagonalize(matrix) {
  const n = matrix.length, a = matrix.map(row => row.slice());
  const vectors = a.map((_, i) => {
    const v = new Float64Array(n);
    v[i] = 1;
    return v;
  });
  for (let sweep = 0; sweep < 64; sweep++) {
    let changed = false;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const b = a[i][j];
      if (Math.abs(b) < 1e-15) continue;
      changed = true;
      const tau = (a[j][j] - a[i][i]) / (2 * b);
      const t = (tau < 0 ? -1 : 1) / (Math.abs(tau) + Math.sqrt(1 + tau * tau));
      const c = 1 / Math.sqrt(1 + t * t), s = t * c;
      a[i][i] -= t * b;
      a[j][j] += t * b;
      a[i][j] = a[j][i] = 0;
      const u = vectors[i], v = vectors[j];
      for (let k = 0; k < n; k++) {
        const x = u[k], y = v[k];
        u[k] = c * x - s * y;
        v[k] = s * x + c * y;
        if (k === i || k === j) continue;
        const p = a[i][k], q = a[j][k];
        a[i][k] = a[k][i] = c * p - s * q;
        a[j][k] = a[k][j] = s * p + c * q;
      }
    }
    if (!changed) return vectors.map((u, i) => ({ u, value: a[i][i] }))
      .sort((x, y) => x.value - y.value);
  }
  throw new RangeError('Collision Laplacian did not converge');
}

export function collisionSpectrum(targets) {
  // Both directed contacts exist. Each supplies one matrix entry.
  const degrees = new Map();
  for (const { label, partner, weight } of targets) {
    const d = (degrees.get(label) ?? 0) + weight;
    if (label === partner || partner == null || !(weight > 0) || !Number.isSafeInteger(d))
      throw new RangeError('Invalid collision graph');
    degrees.set(label, d);
  }
  // Degree only fixes the numerical reduction order. The eigenvalues
  // and oriented eigenvectors determine the axes, never a vertex rank.
  const labels = [...degrees.keys()].sort((a, b) => degrees.get(a) - degrees.get(b));
  const index = new Map(labels.map((p, i) => [p, i]));
  const matrix = labels.map(() => new Float64Array(labels.length));
  for (const { label, partner, weight } of targets) {
    const i = index.get(label), j = index.get(partner);
    if (j === undefined || matrix[i][j]) throw new RangeError('Invalid collision contact');
    matrix[i][j] = -weight / Math.sqrt(degrees.get(label) * degrees.get(partner));
  }
  for (const [i, row] of matrix.entries()) {
    row[i] = 1;
    for (let j = 0; j < i; j++)
      if (row[j] !== matrix[j][i]) throw new RangeError('Asymmetric collision graph');
  }
  return { labels, matrix, spectrum: diagonalize(matrix) };
}

export function collisionFrame(targets) {
  const { labels, matrix, spectrum } = collisionSpectrum(targets);
  const values = spectrum.slice(0, 5).map(m => m.value);
  if (values.length < 5 || Math.abs(values[0]) > 1e-11 ||
      values.some((x, i) => i && !(x - values[i - 1] > 1e-9)))
    throw new RangeError('Ambiguous collision eigenspace');

  const modes = spectrum.slice(1, 4);
  const moments = [], residuals = [];
  for (const { u, value } of modes) {
    const moment = u.reduce((sum, x) => sum + x ** 3, 0);
    if (!(Math.abs(moment) > 1e-9)) throw new RangeError('Ambiguous collision orientation');
    if (moment < 0) for (let i = 0; i < u.length; i++) u[i] *= -1;
    const residual = Math.hypot(...matrix.map((row, i) =>
      row.reduce((sum, x, j) => sum + x * u[j], 0) - value * u[i]));
    if (!(residual < 1e-11)) throw new RangeError('Inaccurate collision mode');
    moments.push(Math.abs(moment));
    residuals.push(residual);
  }
  const coordinates = new Map(labels.map((p, i) => [p, modes.map(({ u }) => u[i])]));
  return { coordinates, values, moments, residuals };
}

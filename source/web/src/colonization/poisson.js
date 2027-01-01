// The unit observation ball sits inside this larger computational box.
export const width = 2.5;

// Diagonalize the discrete periodic Laplacian in a real Fourier basis.
// Each normalized Hartley matrix is its own inverse. A pass transforms
// contiguous rows and cycles the axes so three passes restore xyz order.
export function poisson(n, h, filter) {
  const plane = n * n, size = plane * n;
  const basis = new Float64Array(plane), eigenvalue = new Float64Array(n);
  const inverse = new Float64Array(size), work = new Float64Array(size);
  for (let k = 0; k < n; k++) {
    eigenvalue[k] = -4 * (Math.sin(Math.PI * k / n) / h) ** 2;
    for (let j = 0; j < n; j++) {
      const a = 2 * Math.PI * (k * j % n) / n;
      basis[k * n + j] = (Math.cos(a) + Math.sin(a)) / Math.sqrt(n);
    }
  }
  // Leave the constant mode at zero to fix the pressure gauge.
  // Evaluate a gravity response once per discrete mode, never inside the
  // time loop. The pressure inverse has no filter.
  for (let i = 1; i < size; i++) {
    const lambda = -(eigenvalue[i % n] + eigenvalue[Math.floor(i / n) % n] + eigenvalue[Math.floor(i / plane)]);
    const gain = filter ? filter(lambda) : 1;
    if (!(gain >= 0 && gain <= 1)) throw new RangeError('Invalid gravity mode gain');
    inverse[i] = -gain / lambda;
  }

  function transform(src, dst) {
    for (let row = 0; row < plane; row++) {
      const start = row * n;
      for (let k = 0; k < n; k++) {
        let sum = 0;
        for (let j = 0; j < n; j++) sum += basis[k * n + j] * src[start + j];
        dst[k * plane + row] = sum;
      }
    }
  }
  return values => {
    transform(values, work);
    transform(work, values);
    transform(values, work);
    for (let i = 0; i < size; i++) work[i] *= inverse[i];
    transform(work, values);
    transform(values, work);
    transform(work, values);
  };
}

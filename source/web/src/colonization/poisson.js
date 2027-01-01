import { createKernel } from './kernels.js';

// The unit observation ball sits inside this larger computational box.
export const width = 2.5;

// Diagonalize the discrete periodic Laplacian in a real Fourier basis.
// Each normalized Hartley matrix is its own inverse. A pass transforms
// contiguous rows and cycles the axes so three passes restore xyz order.
export function poisson(n, h, filter, workspace) {
  const plane = n * n, size = plane * n;
  // The live 16³ solve runs all six transforms in one Wasm call. Match
  // Solver in kernels/fluid.rs: values, inverse, basis, then a temporary
  // grid. JS solves in place and uses the first grid as its scratch space.
  const length = 3 * size + plane;
  const kernel = n === 16 && (workspace ?? createKernel('fluid', length * Float64Array.BYTES_PER_ELEMENT));
  const buffer = kernel ? new Float64Array(kernel.memory.buffer, kernel.base, length)
    : new Float64Array(2 * size + plane);
  const work = buffer.subarray(0, size), inverse = buffer.subarray(size, 2 * size);
  const basis = buffer.subarray(2 * size, 2 * size + plane), eigenvalue = new Float64Array(n);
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
    if (kernel && values instanceof Float64Array && values.length === size) {
      work.set(values);
      kernel.exports.solve(kernel.base);
      values.set(work);
      return;
    }
    transform(values, work);
    transform(work, values);
    transform(values, work);
    for (let i = 0; i < size; i++) work[i] *= inverse[i];
    transform(work, values);
    transform(values, work);
    transform(work, values);
  };
}

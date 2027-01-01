import { createKernel } from './kernels.js';

// Upload the lattice once per lighting pass. All batches share the same
// sparse block index and reuse the memory after it for receiver profiles.
export function diffusionSampler() {
  let kernel, scratch, count, topology, parents;

  function reserve(end) {
    const { memory } = kernel;
    if (end > memory.buffer.byteLength) memory.grow(Math.ceil((end - memory.buffer.byteLength) / 65536));
    return memory.buffer;
  }

  function begin(field, deposits) {
    if (!field.size || kernel === null) return;
    const { nx, ny, nz, ox, oy, oz, scale, reference, size, grid } = field;
    // Use the unrestricted floating-point fallback for distant coordinates
    // beyond the range of the signed integer block index.
    const limit = 2 ** 30;
    if (Math.max(Math.abs(ox), Math.abs(oy), Math.abs(oz)) >= limit ||
        deposits.some(d => Math.max(Math.abs(d.i), Math.abs(d.j), Math.abs(d.k)) >= limit)) return;
    count = deposits.length;
    const length = 8 + size + 60 * count;
    // 512 bucket heads and up to 27 (index, end, next) entries per deposit.
    const required = 8 * length + 4 * 512 + 12 * 27 * count;
    kernel ??= createKernel('diffusion', required);
    if (!kernel) return;
    const { base, exports } = kernel;
    scratch = base + required;
    const input = new Float64Array(reserve(scratch), base, length);
    input.set([scale, reference, nx, ny, nz, ox, oy, oz]);
    input.set(grid.subarray(0, size), 8);
    let off = 8 + size;
    for (const d of deposits) {
      input.set([d.i, d.j, d.k, d.red, d.green, d.blue], off);
      // Three zero taps on either side let each four-term gather cross
      // the support boundary without branching or changing its sum.
      input.fill(0, off + 6, off + 60);
      input.set(d.x, off + 9);
      input.set(d.y, off + 27);
      input.set(d.z, off + 45);
      off += 60;
    }
    exports.prepare(base, count);
    return shade;
  }

  function shade(xyz, controls, values, n, divisions, interior, contrast) {
    const branches = divisions === 1;
    const extra = scratch + 24 * n;
    const output = extra + (branches ? 4 : 24) * n;
    const samples = 4 * n * (divisions + 1);
    const buffer = reserve(output + 4 * samples);
    new Float32Array(buffer, scratch, 6 * n).set(xyz.subarray(0, 6 * n));
    if (branches) {
      if (topology !== controls) {
        topology = controls;
        const { nodes, roots } = topology;
        parents = Int32Array.from({ length: nodes.length - roots }, (_, i) => nodes[roots + i].parent - roots);
      }
      new Int32Array(buffer, extra, n).set(parents.subarray(0, n));
    } else new Float32Array(buffer, extra, 6 * n).set(controls.subarray(0, 6 * n));
    const target = new Float32Array(buffer, output, samples);
    // Curves shaded by the 3D texture retain their previous profile.
    if (interior) target.set(values.subarray(0, samples));
    kernel.exports.shade(kernel.base, count, scratch, output, n, divisions, interior, !!contrast);
    values.set(target);
  }

  return begin;
}

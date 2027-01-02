import { profileInputs, uploadProfiles } from './bridge-profiles.js';
import { textureExtent } from './bridge-light.js';
import { lightSpeed } from './dynamics.js';
import { reflected } from './wire-shading.js';
import { overlapTable, unitEnergy } from './light-volume.js';
import { outsideStride } from './gpu-exterior.js';
import { gpuPairs } from './gpu-pairs.js';
import { lightingShader } from './gpu-light.js';

// Each lighting worker owns a single frame until mapAsync resolves. The
// simulation and WebGL thread never wait on a GPU fence or map a buffer.
const bindings = {
  emit: [0, 1, 10, 14],
  intervals: [0, 1, 13],
  splat: [0, 1, 2, 3, 4, 5],
  spreadOutside: [0, 1, 2, 3, 11],
  assemble: [0, 4, 5, 6],
  heatX: [0, 6, 7], heatY: [0, 6, 7], heatZ: [0, 6, 7],
  illuminate: [0, 1, 7, 8, 9, 10, 11, 13],
  profiles: [0, 7, 8, 9, 11],
  whitePoint: [0, 9],
};

async function programs(device) {
  const module = device.createShaderModule({ label: 'Colony light transport', code: lightingShader });
  const passes = {};
  await Promise.all(Object.keys(bindings).map(async entryPoint => {
    passes[entryPoint] = await device.createComputePipelineAsync({
      label: entryPoint, layout: 'auto', compute: { module, entryPoint },
    });
  }));
  return passes;
}

function sourceData(values, lamps, count) {
  for (let i = 0; i < count; i++) {
    const { position, distance, color, userData } = lamps[i];
    const { phase, slot, offset, power, colored } = userData;
    const j = 16 * i;
    position.toArray(values, j);
    // Some moving bridge peaks are much narrower than one world-space
    // float. Preserve the residual so direct rays subtract locally.
    const lo = 16 * count + 4 * i;
    values[lo] = position.x - values[j];
    values[lo + 1] = position.y - values[j + 1];
    values[lo + 2] = position.z - values[j + 2];
    values[j + 3] = distance;
    color.toArray(values, j + 4);
    values[j + 7] = slot;
    for (let c = 0; c < 3; c++) {
      const k = offset + (slot < 0 ? 2 * c : 0);
      values[j + 8 + c] = phase?.[k] ?? 1;
      values[j + 12 + c] = phase?.[k + 1] ?? 0;
    }
    values[j + 11] = power;
    values[j + 15] = Number(colored);
  }
}

// A cell maps to consecutive blocks. The entries after the prefix
// table give the source offset and actual length of each block.
function cellBlocks(index, starts) {
  const n = starts.length;
  let blocks = 0;
  for (let i = 0; i + 1 < n; i++) {
    index[i] = blocks;
    const end = starts[i + 1];
    for (let j = starts[i]; j < end; j += 64) {
      index[n + 2 * blocks] = j;
      index[n + 2 * blocks + 1] = Math.min(64, end - j);
      blocks++;
    }
  }
  index[n - 1] = blocks;
  return blocks;
}

function bridgeInputs(links, interior) {
  const curves = [];
  if (links && interior < Infinity) {
    for (const mesh of [links.quads, links.spans]) {
      if (!mesh.instanceCount) continue;
      const { xyz, handles, count } = profileInputs(mesh, interior, true);
      uploadProfiles(mesh, count);
      if (count) curves.push({ xyz, handles, count, target: mesh.attributes.ambientStart.data.array });
    }
  }
  return curves;
}

function receivers(data, drawing, curves, n) {
  const { points, edges, projection, light } = drawing;
  const { start, count } = points.drawRange;
  const { position, color, diameter } = points.attributes;
  const xyz = edges.attributes.position.array;
  function point(array, i, j, w) {
    data[j] = array[i];
    data[j + 1] = array[i + 1];
    data[j + 2] = array[i + 2];
    data[j + 3] = w;
  }
  for (let i = 0; i < count; i++) {
    point(position.array, 3 * (start + i), 4 * i, start + i);
    point(color.array, 3 * (start + i), 4 * (n + i), 0);
  }
  for (const { i } of projection.visible())
    data[4 * (n + i - start) + 3] = diameter.array[i];
  for (let i = 0; i < edges.drawRange.count; i++)
    point(xyz, 3 * i, 4 * (count + i), light.lit.has(i >> 1) ? -2 : -1);
  let offset = 4 * (n + count);
  for (const curve of curves) {
    for (let i = 0; i < curve.count; i++) {
      for (let k = 0; k < 6; k++) {
        data[offset + k] = curve.xyz[6 * i + k];
        data[offset + 6 + k] = curve.handles[6 * i + k];
      }
      offset += 12;
    }
  }
}

function readLight(data, drawing, curves, n) {
  const { points, quads, edges, light } = drawing;
  const { start, count } = points.drawRange;
  const { ambient, radiance, emission } = points.attributes;
  for (let i = 0; i < count; i++) {
    const j = 3 * (i + start);
    for (let k = 0; k < 3; k++) {
      ambient.array[j + k] = data[4 * i + k + 1];
      radiance.array[j + k] = data[4 * (n + i) + k];
      emission.array[j + k] = data[4 * (2 * n + i) + k];
    }
  }
  quads.attributes.ambientStart.data.array.set(data.subarray(4 * count, 4 * n));
  const rgba = edges.attributes.color.array;
  for (let i = 0; i < edges.drawRange.count; i++) {
    if (light.lit.has(i >> 1)) continue;
    for (let k = 0; k < 3; k++) rgba[4 * i + k] = data[4 * (n + count + i) + k];
    rgba[4 * i + 3] = reflected;
  }
  let offset = 4 * (2 * n + count);
  for (const { count, target } of curves) {
    const end = offset + 68 * count;
    target.set(data.subarray(offset, end));
    offset = end;
  }
  return data[8 * n + 3];
}

export async function gpuLighting() {
  const adapter = await globalThis.navigator?.gpu?.requestAdapter();
  if (!adapter || adapter.info?.isFallbackAdapter) return;
  const device = await adapter.requestDevice();
  const passes = await programs(device), pairs = gpuPairs();
  const buffers = [], host = [], groups = new Map();
  const u = GPUBufferUsage;
  let failed;
  device.lost.then(info => { failed = new Error(info.message || 'Device lost'); });
  device.onuncapturederror = e => { failed = e.error; };

  // Retain bind groups and geometrically grown buffers between jobs.
  function reserve(id, size) {
    const previous = buffers[id];
    if (previous && size <= previous.size) return previous;
    const limit = id === 12 ? device.limits.maxBufferSize : device.limits.maxStorageBufferBindingSize;
    if (size > limit) throw new RangeError('Light buffer exceeds device limit');
    const usage = id === 12 ? u.MAP_READ | u.COPY_DST :
      id === 0 ? u.UNIFORM | u.COPY_DST : u.STORAGE | u.COPY_DST | u.COPY_SRC;
    previous?.destroy();
    groups.clear();
    const capacity = Math.min(limit, 2 ** Math.ceil(Math.log2(Math.max(256, size))));
    return buffers[id] = device.createBuffer({ size: capacity, usage });
  }
  function array(id, length, Type = Float32Array) {
    if (!host[id] || host[id].length < length) host[id] = new Type(2 * length);
    return host[id].subarray(0, length);
  }
  function write(id, data) {
    device.queue.writeBuffer(reserve(id, data.byteLength), 0, data);
  }
  function bind(name) {
    if (!groups.has(name)) groups.set(name, device.createBindGroup({
      label: name, layout: passes[name].getBindGroupLayout(0),
      entries: bindings[name].map(binding => ({ binding, resource: { buffer: buffers[binding] } })),
    }));
    return groups.get(name);
  }

  write(2, Float32Array.from(overlapTable()));
  const params = new Uint32Array(24), values = new Float32Array(params.buffer);
  return async function compute(drawing, { lamps, count, field }, packet) {
    if (failed) throw failed;
    const buds = drawing.points.drawRange.count, wires = drawing.edges.drawRange.count;
    const lattice = field?.lattice;
    if (!lattice?.size || !buds || count < 128) return;
    const { nx, ny, nz, ox, oy, oz, scale, reference } = lattice;
    const data = pairs(lamps, count, lattice);
    if (!data) return;
    const { dense, outer, starts } = data;
    for (let i = 0; i < outer.length; i += 8) {
      if (Math.max(Math.abs(outer[i]), Math.abs(outer[i + 1]), Math.abs(outer[i + 2])) >= 2 ** 30) return;
    }
    lattice.interior = outer.length ? field.interior : Infinity;
    const curves = bridgeInputs(drawing.links, lattice.interior);
    const profiles = curves.reduce((sum, curve) => sum + curve.count, 0);
    const width = textureExtent(nx), height = textureExtent(ny), depth = textureExtent(nz);
    const gridBytes = 16 * width * height * depth;
    const n = buds + wires;
    const resultBytes = 16 * (2 * n + buds + profiles * 17);
    const blocks = array(4, 3 * starts.length + 2 * Math.ceil(dense.length / 512), Uint32Array);
    const blockCount = cellBlocks(blocks, starts);
    if (blockCount > device.limits.maxComputeWorkgroupsPerDimension) return;

    params.set([width, height, depth, outer.length / 8]);
    values.set([ox, oy, oz, scale], 4);
    params.set([nx, ny, nz, dense.length / 8, count, buds, wires, profiles], 8);
    values.set([unitEnergy, reference], 16);
    params[18] = starts.length - 1;
    params[19] = packet.metric.cells;
    values[20] = packet.metric.spacing;
    values[21] = 2 / (lightSpeed * lightSpeed);
    write(0, params);
    reserve(1, count * 48);
    write(3, new Float32Array(dense.buffer, dense.byteOffset, dense.length + outer.length));
    write(4, blocks.subarray(0, starts.length + 2 * blockCount));
    reserve(5, blockCount * 64 * 16);
    reserve(6, gridBytes);
    reserve(7, gridBytes);
    const points = array(8, 4 * (n + buds + 3 * profiles));
    receivers(points, drawing, curves, n);
    write(8, points);
    reserve(9, resultBytes);
    const sources = array(10, 20 * count);
    sourceData(sources, lamps, count);
    write(10, sources);
    const batches = Math.ceil(outer.length / 512);
    reserve(11, Math.max(1, batches) * 64 * outsideStride);
    const staging = reserve(12, resultBytes + gridBytes);
    reserve(13, 768 * 4 * Math.ceil(count / 32));
    const potential = array(14, packet.buffers.potential.length);
    potential.set(packet.buffers.potential);
    write(14, potential);

    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    function dispatch(name, x, y = 1, z = 1) {
      if (!x) return;
      pass.setPipeline(passes[name]);
      pass.setBindGroup(0, bind(name));
      pass.dispatchWorkgroups(x, y, z);
    }
    dispatch('emit', Math.ceil(count / 64));
    dispatch('intervals', Math.ceil(count / 32));
    dispatch('splat', blockCount);
    dispatch('spreadOutside', batches);
    dispatch('assemble', width / 4, height / 4, depth / 4);
    dispatch('heatX', height * depth);
    dispatch('heatY', width * depth);
    dispatch('heatZ', width * height);
    dispatch('illuminate', Math.ceil(n / 64));
    dispatch('profiles', Math.ceil(profiles * 17 / 64));
    dispatch('whitePoint', 1);
    pass.end();
    encoder.copyBufferToBuffer(buffers[9], 0, staging, 0, resultBytes);
    encoder.copyBufferToBuffer(buffers[7], 0, staging, resultBytes, gridBytes);
    device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ, 0, resultBytes + gridBytes);
    try {
      if (failed) throw failed;
      const mapped = staging.getMappedRange(0, resultBytes + gridBytes);
      const results = new Float32Array(mapped, 0, resultBytes / 4);
      if (!(results[0] > 0) || !Number.isFinite(results[8 * n + 3]))
        throw new Error('Invalid lighting output');
      packet.peak = readLight(results, drawing, curves, n);
      let rgba = packet.buffers.rgba;
      if (!rgba || rgba.byteLength < gridBytes) rgba = packet.buffers.rgba = new Float32Array(gridBytes / 4);
      rgba.set(new Float32Array(mapped, resultBytes));
      lattice.rgba = rgba;
      return lattice;
    } finally {
      staging.unmap();
    }
  };
}

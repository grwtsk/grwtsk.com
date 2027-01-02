import { textureExtent, writeTexture } from './bridge-light.js';
import { uploadProfiles } from './bridge-profiles.js';

// Only transfer storage owned by the frame. Solver memory, Three.js buffers
// and the lens backing the live contact test must remain attached.
function copy(buffers, key, source, length = source.length) {
  let data = buffers[key];
  if (!data || data.length < length) data = buffers[key] = new source.constructor(length);
  data.set(source.subarray(0, length));
}

export function snapshot(drawing, frame, camera, cut, flow, settings, buffers = {}) {
  const { cells, width, spacing, potential } = settings.metric;
  copy(buffers, 'potential', potential);
  copy(buffers, 'deflection', drawing.projection.lens.data);
  copy(buffers, 'offsets', flow.offsets);
  buffers.fronts = drawing.light.snapshot(buffers.fronts);
  for (const key of ['color', 'priority']) copy(buffers, key, drawing.points.attributes[key].array);
  return {
    buffers, cut, width: frame.width, height: frame.height, dark: frame.dark,
    scale: settings.scale, wireWidth: settings.wireWidth, radius: drawing.projection.triggerRadius,
    metric: { cells, width, spacing }, fronts: buffers.fronts.subarray(0, 5 * drawing.light.lights.size),
    projection: camera.projectionMatrix.elements, inverse: camera.matrixWorldInverse.elements,
  };
}

export function project(drawing, camera, metric, packet) {
  drawing.projection.frame(packet.width, packet.height, camera, packet.scale, metric,
    packet.radius, packet.wireWidth, packet.buffers.deflection);
}

function attributes(drawing, { counts, profiles }, visit) {
  const { points, quads, links } = drawing;
  for (const key of ['position', 'diameter', 'emission', 'radiance', 'ambient'])
    visit(key, points.attributes[key], points.attributes[key].array.length);
  const meshes = [quads, links?.quads, links?.spans];
  for (let i = 0; i < meshes.length; i++) {
    if (!counts[i]) continue;
    for (const key of ['branchStart', 'control1', 'color', 'ambientStart']) {
      const buffer = meshes[i].attributes[key].data;
      if (i && key === 'ambientStart') {
        if (!profiles[i]) continue;
        visit(i + 'profileIndex', meshes[i].attributes.profileIndex, counts[i]);
        // This array backs the texture. It is not a bridge vertex input.
        visit(i + key, buffer, profiles[i] * buffer.stride, true);
      } else visit(i + key, buffer, counts[i] * buffer.stride);
    }
  }
}

export function pack(drawing, packet, field) {
  const { points, quads, links } = drawing;
  packet.counts = [quads.instanceCount, links?.quads.instanceCount, links?.spans.instanceCount];
  packet.profiles = [0, 0, 0];
  if (links && field?.interior !== Infinity) {
    if (packet.counts[1]) packet.profiles[1] = links.quads.userData.atlas.count;
    if (packet.counts[2]) packet.profiles[2] = links.spans.userData.atlas.count;
  }
  packet.range = points.drawRange;
  if (field) {
    const { nx, ny, nz, ox, oy, oz, scale, interior, size } = field;
    const width = textureExtent(nx), height = textureExtent(ny);
    packet.lattice = { nx, ny, nz, ox, oy, oz, scale, interior, size, width, height };
    const length = 4 * width * height * textureExtent(nz);
    let rgba = packet.buffers.rgba;
    if (!rgba || rgba.length < length) rgba = packet.buffers.rgba = new Float32Array(length);
    // WebGPU maps the padded texture directly into the transfer buffer.
    if (field.rgba !== rgba) writeTexture(field, rgba, width, height);
  }
  attributes(drawing, packet, (key, buffer, length) => copy(packet.buffers, key, buffer.array, length));
  return packet;
}

export function unpack(drawing, packet, grid) {
  const { counts, range, buffers, lattice } = packet;
  const { points, quads, links } = drawing;
  points.setDrawRange(range.start, range.count);
  quads.instanceCount = counts[0];
  if (links) {
    links.quads.instanceCount = counts[1];
    links.resize(counts[2]);
  }
  function upload(key, buffer, length, texture = false) {
    buffer.array.set(buffers[key].subarray(0, length));
    if (!texture) buffer.needsUpdate = true;
  }
  for (const key of ['color', 'priority']) upload(key, points.attributes[key], buffers[key].length);
  attributes(drawing, packet, upload);
  if (links) {
    uploadProfiles(links.quads, packet.profiles[1]);
    if (counts[2]) uploadProfiles(links.spans, packet.profiles[2]);
  }
  grid.update(lattice && { ...lattice, rgba: buffers.rgba });
}

export const transfers = ({ buffers }) => Object.values(buffers).map(array => array.buffer);

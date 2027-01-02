import {
  BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry,
  InstancedInterleavedBuffer, InterleavedBufferAttribute,
  Matrix4, Mesh, Points, Scene, ShaderMaterial, Vector2, Vector4, WebGLRenderer,
} from 'three';
import { wireReceivers, wireShading } from './wire-shading.js';
import { framePool } from './frame-pool.js';
import { snapshot, unpack, project as projectFrame } from './frame-data.js';
import { bridgeCurves } from './bridge-geometry.js';
import { bridgeLighting, bridgeVertex } from './bridge-light.js';
import { installProfiles, profileInputs, uploadProfiles } from './bridge-profiles.js';
import { connectionLight } from './connection-light.js';
import { budVolume, lightSpeed } from './dynamics.js';
import { createLens } from './lensing.js';
import { lensMaterial, lensVertex } from './lens-material.js';
import { paintSurfaces, paintZeros, projectZero, sphereLayers, sphereSilhouettes, zeroVertex } from './spheres.js';
import { pointLights } from './point-lights.js';
import { exposure } from './interference.js';
import { mappedCurves, writeCurve } from './curves.js';
import { branchSignals, charcoal, displayColor, stretchChannels, white } from './signals.js';
import { circleRadius, touches } from './circular-contact.js';
import { ambientTint, luminance, referenceDiameter, sourceAt, volumeColor, volumeFragment, whitePoint } from './transfer.js';

// Gate the original pigment. Scattered light may reach any receiver.
function neutral(rgb, i) {
  const y = luminance(rgb[i], rgb[i + 1], rgb[i + 2]);
  rgb[i] = rgb[i + 1] = rgb[i + 2] = y;
}

// Apply the palette after interference and illumination. Every shared-zero
// bridge (including its moving spans) stays red, every local limb grey.
const redFloor = 0.64, redHighlight = 0.045;
function wireInk(color, bridge) {
  const y = luminance(color.r, color.g, color.b);
  return bridge
    ? color.setRGB(redFloor + (1 - redFloor) * y, redHighlight * y, redHighlight * y)
    : color.setScalar(y);
}

// Unit-albedo Lambertian reflection divides incident power by π.
// The mean positive cosine over a spherical receiver is 1/4.
const diffuse = 1 / (4 * Math.PI);

// Seeking only affects the previous and current partial generations.
// The complete vertices between them already occupy their final positions.
function markChanges(buffer, stride, previous, current, full = false) {
  buffer.clearUpdateRanges();
  if (full) {
    buffer.needsUpdate = true;
    return;
  }
  for (const span of [previous, current]) {
    if (span && span.end > span.begin)
      buffer.addUpdateRange(stride * span.begin, stride * (span.end - span.begin));
  }
  if (buffer.updateRanges.length) buffer.needsUpdate = true;
}

// One cubic per recorded growth step. At a fixed flow only partial
// generations change. A new flow remaps the entire trace before cutting.
export function wireGeometry(limbs) {
  const geometry = new BufferGeometry();
  const xyz = new Float32Array(6 * limbs.length);
  const handles = new Float32Array(6 * limbs.length);
  const position = new BufferAttribute(xyz, 3).setUsage(DynamicDrawUsage);
  const endpoints = new InstancedInterleavedBuffer(xyz, 6).setUsage(DynamicDrawUsage);
  const controls = new InstancedInterleavedBuffer(handles, 6).setUsage(DynamicDrawUsage);
  geometry.setAttribute('position', position);
  geometry.setDrawRange(0, 0);
  const original = i => limbs[i];
  function fill(read) {
    for (let i = 0; i < limbs.length; i++) {
      const limb = read(i);
      for (let j = 0; j < 3; j++) xyz[6 * i + j] = limb.start[j];
      writeCurve(limb, 1, xyz, handles, 6 * i);
    }
  }
  fill(original);
  let last;
  function update(cut, read = original, full = false) {
    if (!full && cut.time === last?.time) return;
    // Restore only last frame's moving vertices. All others are already
    // correct, including after a seek past many generations in either direction.
    if (full) fill(read);
    else if (last) for (let i = last.begin; i < last.end; i++)
      writeCurve(read(i), 1, xyz, handles, 6 * i);
    for (let i = cut.complete; i < cut.edges; i++)
      writeCurve(read(i), cut.growth, xyz, handles, 6 * i);
    const current = { begin: cut.complete, end: cut.edges, time: cut.time };
    markChanges(position, 6, last, current, full);
    markChanges(endpoints, 6, last, current, full);
    markChanges(controls, 6, last, current, full);
    geometry.setDrawRange(0, cut.edges * 2);
    last = current;
  }
  return { geometry, endpoints, controls, update };
}

// Each growth step instances the same strip of (curve parameter, side)
// pairs. All subdivisions share the original controls and RGBA endpoints.
const bridgeDivisions = 16;
function branchQuads({ endpoints, controls }, colors, divisions = 5, geometry = new InstancedBufferGeometry()) {
  const vertices = [], triangles = [];
  for (let j = 0; j <= divisions; j++) {
    const t = j / divisions, i = 2 * j;
    vertices.push(t, -1, 0, t, 1, 0);
    if (j < divisions) triangles.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
  }
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(vertices), 3));
  geometry.setIndex(triangles);
  geometry.setAttribute('branchStart', new InterleavedBufferAttribute(endpoints, 3, 0));
  geometry.setAttribute('branchEnd', new InterleavedBufferAttribute(endpoints, 3, 3));
  geometry.setAttribute('control1', new InterleavedBufferAttribute(controls, 3, 0));
  geometry.setAttribute('control2', new InterleavedBufferAttribute(controls, 3, 3));
  geometry.setAttribute('color', new InterleavedBufferAttribute(colors, 4, 0));
  geometry.setAttribute('endColor', new InterleavedBufferAttribute(colors, 4, 4));
  // Short growth steps need just their two endpoints. A bridge can
  // cross the whole tree, so light every existing subdivision on it.
  const bridge = divisions === bridgeDivisions;
  // Each entry is contrast followed by linear RGB irradiance. Pack
  // bridge profiles into one floating-point texture so a long cubic
  // does not exhaust the GPU's vertex attribute slots.
  const steps = bridge ? divisions + 1 : 2, stride = 4 * steps;
  const columns = bridge ? Math.max(1, Math.ceil(Math.sqrt(endpoints.count / steps))) : 1;
  const rows = Math.ceil(endpoints.count / columns);
  const ambient = dynamic(new Float32Array(stride * columns * rows), stride);
  for (let j = 0; j < ambient.array.length; j += 4) ambient.array[j] = 1;
  geometry.setAttribute('ambientStart', new InterleavedBufferAttribute(ambient, 4, 0));
  geometry.setAttribute('ambientEnd', new InterleavedBufferAttribute(ambient, 4, stride - 4));
  if (bridge) installProfiles(geometry, columns, rows);
  geometry.instanceCount = 0;
  return geometry;
}

const dynamic = (data, size) => new InstancedInterleavedBuffer(data, size).setUsage(DynamicDrawUsage);
const knotStride = 5; // Curve parameter followed by linear RGBA.

// Restrict the cubic to each consecutive pair of profile knots. On the
// penultimate line of de Casteljau's triangle, b - a is P'(t) / 3.
// Evaluating that line at the neighboring t gives the exact inner handle
// for this span, including when the knots are very unevenly spaced.
function writeSpans({ positions, handles }, i, profile, spans, offset) {
  const { branchStart, control1, color } = spans.attributes;
  const xyz = branchStart.data.array, controls = control1.data.array, rgba = color.data.array;
  for (let j = 0; j < profile.length; j += knotStride) {
    const t = profile[j], u = 1 - t, first = j === 0, last = j + knotStride === profile.length;
    for (let axis = 0; axis < 3; axis++) {
      const k = 6 * i + axis, m = 6 * offset + axis;
      const mid = u * handles[k] + t * handles[k + 3];
      const a = u * (u * positions[k] + t * handles[k]) + t * mid;
      const b = u * mid + t * (u * handles[k + 3] + t * positions[k + 3]);
      const point = u * a + t * b;
      if (!first) {
        xyz[m - 3] = point;
        controls[m - 3] = a + profile[j - knotStride] * (b - a);
      }
      if (!last) {
        xyz[m] = point;
        controls[m] = a + profile[j + knotStride] * (b - a);
      }
    }
    for (let c = 0; c < 4; c++) {
      if (!first) rgba[8 * offset - 4 + c] = profile[j + 1 + c];
      if (!last) rgba[8 * offset + c] = profile[j + 1 + c];
    }
    if (!last) offset++;
  }
  return offset;
}

// Keep the resting bridges in one batch. Lit ones move into a second
// instanced batch shared by WebGL and Canvas, with one cubic per interval.
function bridgeDrawing(trace, wires, focusPrime) {
  if (!trace.bridges?.length) return;
  const curves = bridgeCurves(trace, wires, focusPrime);
  const endpoints = dynamic(curves.positions, 6), controls = dynamic(curves.handles, 6);
  const colors = dynamic(new Float32Array(curves.rgba.length), 8);
  const quads = branchQuads({ endpoints, controls }, colors, bridgeDivisions);
  const spans = new InstancedBufferGeometry();
  spans.instanceCount = 0;
  const ink = new Color();
  let dirty, moved, capacity = 0;

  function resize(count) {
    if (count > capacity) {
      if (capacity) spans.dispose();
      capacity = Math.max(count, 2 * capacity);
      const allocate = size => dynamic(new Float32Array(capacity * size), size);
      branchQuads({ endpoints: allocate(6), controls: allocate(6) }, allocate(8), bridgeDivisions, spans);
    }
    spans.instanceCount = count;
  }
  function updateSpans(mask) {
    let count = 0;
    for (let i = 0; i < quads.instanceCount; i++) {
      const profile = curves.profiles[i];
      if (!profile) continue;
      colors.array[8 * i + 3] = colors.array[8 * i + 7] = 0;
      count += profile.length / knotStride - 1;
    }
    resize(count);
    if (!count) return;
    let offset = 0;
    for (let i = 0; i < quads.instanceCount; i++) {
      const profile = curves.profiles[i];
      if (profile) offset = writeSpans(curves, i, profile, spans, offset);
    }
    const { branchStart, control1, color } = spans.attributes;
    if (mask) for (let j = 0; j < count * 2; j++)
      mask(branchStart.data.array, 3 * j, color.data.array, 4 * j);
    branchStart.data.needsUpdate = control1.data.needsUpdate = color.data.needsUpdate = true;
  }
  return {
    ...curves, quads, spans, resize,
    move(time, changed, rootPositions) {
      const count = curves.move(time, changed, rootPositions);
      dirty = count !== quads.instanceCount;
      moved = changed;
      if (dirty || changed) endpoints.needsUpdate = controls.needsUpdate = true;
      quads.instanceCount = count;
    },
    shade(dark, lights, recolor, mask) {
      if (dirty || recolor) {
        curves.shade(ink.setHex(dark ? white : charcoal).r, lights);
        colors.array.set(curves.rgba);
        colors.needsUpdate = true;
      }
      if (dirty || recolor || ((moved || mask) && spans.instanceCount)) updateSpans(mask);
      dirty = moved = false;
    },
    dispose() { quads.dispose(); spans.dispose(); },
  };
}

// Remove the common grey component of a collision mixture so even a
// nearly neutral chord has a legible hue. Keep the same luminance limits
// as the resting buds by mixing towards black or white as needed.
function strikeColor({ rgb }, range, dark, out) {
  const total = rgb[0] + rgb[1] + rgb[2];
  const channels = range && total ? stretchChannels(rgb, range) : rgb;
  const lo = Math.min(...channels), span = Math.max(...channels) - lo;
  if (!span) return out.setHex(dark ? white : charcoal);
  const [r, g, b] = channels.map(value => (value - lo) / span);
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  out.setRGB(r, g, b);
  if (dark && luminance < 0.18) {
    const mix = (0.18 - luminance) / (1 - luminance);
    out.multiplyScalar(1 - mix).addScalar(mix);
  }
  if (!dark && luminance > 0.24) out.multiplyScalar(0.24 / luminance);
  return out;
}

// The same buffers drive both projections. An edge carries its child's
// accumulated signal. The zero markers share the first position slots,
// but only terminal buds enter the mass, contact and picking range.
export function drawingGeometry(trace, focusPrime, bridgeGrid) {
  const signals = branchSignals(trace);
  const wires = wireGeometry(trace.limbs);
  const links = bridgeDrawing(trace, wires, focusPrime);
  const edges = wires.geometry;
  const points = new BufferGeometry();
  points.setDrawRange(trace.roots, 0);
  const indices = [], slots = new Int32Array(signals.length).fill(-1);
  // Only edges set the weight range. Use the full trace so newly visible
  // branches never rescale those already drawn.
  let minWeight = Infinity, maxWeight = -Infinity;
  for (let i = 0; i < signals.length; i++) {
    if (i < trace.roots || signals[i].leaf) indices.push(i);
    if (i >= trace.roots) {
      minWeight = Math.min(minWeight, signals[i].weight);
      maxWeight = Math.max(maxWeight, signals[i].weight);
    }
  }
  const position = new BufferAttribute(new Float32Array(3 * indices.length), 3).setUsage(DynamicDrawUsage);
  const diameter = new BufferAttribute(new Float32Array(indices.length), 1).setUsage(DynamicDrawUsage);
  const edgeColors = new BufferAttribute(new Float32Array(8 * trace.limbs.length), 4);
  const colors = new InstancedInterleavedBuffer(edgeColors.array, 8).setUsage(DynamicDrawUsage);
  const quads = branchQuads(wires, colors);
  const rootStart = new Uint8Array(trace.limbs.length);
  quads.setAttribute('rootStart', new InstancedBufferAttribute(rootStart, 1));
  for (let i = 0; i < trace.limbs.length; i++) {
    rootStart[i] = Number(trace.nodes[trace.roots + i].parent < trace.roots);
    const fraction = maxWeight === minWeight ? 0.5
      : (signals[trace.roots + i].weight - minWeight) / (maxWeight - minWeight);
    const alpha = 0.13 + 0.74 * fraction;
    edgeColors.setW(2 * i, alpha);
    edgeColors.setW(2 * i + 1, alpha);
  }
  const pointColors = new BufferAttribute(new Float32Array(3 * indices.length), 3).setUsage(DynamicDrawUsage);
  const priority = new BufferAttribute(new Uint8Array(indices.length), 1).setUsage(DynamicDrawUsage);
  edges.setAttribute('color', edgeColors);
  points.setAttribute('position', position);
  points.setAttribute('diameter', diameter);
  points.setAttribute('color', pointColors);
  const budAmbient = new BufferAttribute(new Float32Array(3 * indices.length), 3).setUsage(DynamicDrawUsage);
  points.setAttribute('emission', new BufferAttribute(new Float32Array(3 * indices.length), 3).setUsage(DynamicDrawUsage));
  points.setAttribute('ambient', budAmbient);
  points.setAttribute('radiance', new BufferAttribute(new Float32Array(pointColors.array.length), 3).setUsage(DynamicDrawUsage));
  points.setAttribute('priority', priority);
  const projection = budProjection(points, indices);
  // A sphere's volume is proportional to the cube of its diameter.
  // Root markers have a screen glyph but no volume in the physical model.
  const size = (i, growth = 1) => i < trace.roots ? 0
    : referenceDiameter * Math.cbrt(budVolume(trace, signals[i].weight, growth));
  indices.forEach((i, j) => {
    slots[i] = j;
    position.array.set(trace.nodes[i].position, j * 3);
    diameter.setX(j, size(i));
  });

  // A selected tip can rotate outside the viewport. Use the actual
  // displaced end of its visible growth segment before camera clipping.
  function budPosition(node, out) {
    const j = slots[node], { start, count } = points.drawRange;
    if (j >= start && j < start + count) return out.fromBufferAttribute(position, j);
  }

  function pointCount(edges) {
    let lo = trace.roots, hi = indices.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (indices[mid] < trace.roots + edges) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  // A bud prime selects one tip. A source prime selects its whole support.
  // Keep an individually linked tip pickable if another silhouette
  // overlaps the center. A source link changes only the resting grey.
  const individual = trace.positions?.has(focusPrime);
  const focused = focusPrime && indices.map(i =>
    i >= trace.roots && (trace.buds?.get(i)?.prime === focusPrime ||
      trace.votes[i].some(vote => vote.label === focusPrime)));
  let dark, last, mapped, playing = false;
  const color = new Color(), strike = new Color(), colorWhite = new Color(white);
  const levels = new Float64Array(indices.length);
  const colored = new Int8Array(indices.length);
  const light = connectionLight(trace, indices, edgeColors.array);
  const hue = i => strikeColor(signals[i], trace.colorRange, dark, new Color());
  // The same light grid illuminates the tips and the two endpoints of
  // each short limb. Preserve the original ink for unlit geometry and
  // the signed interference along any limb carrying a traveling wave.
  const casts = new Set();
  const indirect = bridgeGrid?.gpuWires && wireReceivers(trace.limbs.length);
  edges.setAttribute('radiance', new BufferAttribute(new Float32Array(6 * trace.limbs.length), 3));
  // Evaluate before projection. Neither camera depth nor a selected
  // bud's draw priority can move a receiver into another neighborhood.
  const ambientContrast = energy => light.restingVolume ? Math.sqrt((0.18 + energy) / (1 + energy)) : 1;
  let contrast = ambientContrast(0);
  const limbLight = quads.attributes.ambientStart.data;
  function fieldAt(sample, values, at, x, y, z) {
    sample(x, y, z, values, at + 1);
    values[at] = ambientContrast(ambientTint(values, at + 1));
  }
  function shadeBranches(sample, shade) {
    // Read each growth joint once, then reuse it at every incident limb.
    const xyz = edges.attributes.position.array, values = limbLight.array;
    if (shade) {
      shade(xyz, trace, values, quads.instanceCount, 1, 0, light.restingVolume);
      limbLight.needsUpdate = true;
      return;
    }
    for (let i = 0; i < quads.instanceCount; i++) {
      const j = 6 * i, parent = trace.nodes[trace.roots + i].parent - trace.roots;
      if (parent < 0) fieldAt(sample, values, 8 * i, xyz[j], xyz[j + 1], xyz[j + 2]);
      else for (let c = 0; c < 4; c++) values[8 * i + c] = values[8 * parent + 4 + c];
      fieldAt(sample, values, 8 * i + 4, xyz[j + 3], xyz[j + 4], xyz[j + 5]);
    }
    limbLight.needsUpdate = true;
  }
  function shadeCurves(mesh, sample, interior = 0, shade) {
    if (!mesh?.instanceCount) return;
    const { xyz, handles, count } = profileInputs(mesh, interior, bridgeGrid?.gpuWires);
    const buffer = mesh.attributes.ambientStart.data, values = buffer.array, n = buffer.stride / 4 - 1;
    if (shade) {
      if (count) shade(xyz, handles, values, count, n, 0, light.restingVolume);
      uploadProfiles(mesh, count);
      return;
    }
    for (let i = 0; i < count; i++) {
      const j = 6 * i, at = i * buffer.stride;
      for (let k = 0; k <= n; k++) {
        const t = k / n, u = 1 - t;
        const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
        const x = a * xyz[j] + b * handles[j] + c * handles[j + 3] + d * xyz[j + 3];
        const y = a * xyz[j + 1] + b * handles[j + 1] + c * handles[j + 4] + d * xyz[j + 4];
        const z = a * xyz[j + 2] + b * handles[j + 2] + c * handles[j + 5] + d * xyz[j + 5];
        fieldAt(sample, values, at + 4 * k, x, y, z);
      }
    }
    uploadProfiles(mesh, count);
  }
  function illuminate(receive, ambient, field) {
    contrast = ambientContrast(ambient?.intensity ?? 0);
    const sample = ambient?.userData?.sampleRGB;
    if (sample) {
      const shade = field?.sampleRGB === sample && field.profiles?.();
      shadeBranches(sample, shade);
      const lattice = field?.lattice;
      const interior = bridgeGrid?.update(lattice) ? lattice.interior : 0;
      if (interior < Infinity) {
        shadeCurves(links?.quads, sample, interior, shade);
        shadeCurves(links?.spans, sample, interior, shade);
      }
    }
    const budLight = points.attributes.radiance.array;
    const { start, count } = points.drawRange;
    for (let j = start; j < start + count; j++) {
      const at = 8 * (indices[j] - trace.roots) + 5;
      for (let c = 0; c < 3; c++) {
        budAmbient.array[3 * j + c] = limbLight.array[at + c];
        budLight[3 * j + c] *= diffuse;
      }
    }
    budAmbient.needsUpdate = true;
    if (indirect) return indirect(edges, light.lit, receive);
    receive(edges);
    const incoming = edges.attributes.radiance.array, rgba = edgeColors.array;
    for (let j = 0; j < edges.drawRange.count; j++) {
      const i = j >> 1, k = 3 * j, p = 4 * j;
      const peak = diffuse * Math.max(incoming[k], incoming[k + 1], incoming[k + 2]);
      if (!peak || light.lit.has(i)) continue;
      casts.add(i);
      for (let c = 0; c < 3; c++)
        rgba[p + c] = (rgba[p + c] + diffuse * incoming[k + c]) / (1 + peak);
      rgba[p + 3] = (rgba[p + 3] + peak) / (1 + peak);
    }
    if (casts.size) colors.needsUpdate = edgeColors.needsUpdate = true;
  }

  function update(cut, isDark, flow, active, onProject, reduced, delta = Infinity, defer = false, fronts) {
    if (casts.size) {
      for (const i of casts)
        for (let k = 8 * i; k < 8 * i + 8; k++) edgeColors.array[k] = light.rest[k];
      colors.needsUpdate = edgeColors.needsUpdate = true;
      casts.clear();
    }
    move(cut, flow, defer);
    // Resolve contacts and any forecast against this frame before painting.
    // A forecast brightens gradually as the predicted contact approaches.
    const { contacts } = projection;
    const dots = projection.visible();
    const next = onProject?.(dots, contacts);
    const preview = next && !reduced ? 0.5 + 0.5 * Math.sin(next.phase * Math.PI / 2) ** 2 : 0.5;
    const themeChanged = dark !== isDark;
    if (themeChanged) {
      if (dark !== undefined) edgeColors.array.set(light.rest);
      dark = isDark;
      for (let i = 0; i < trace.limbs.length; i++) {
        const signal = signals[trace.roots + i];
        displayColor(signal, dark, color, trace.colorRange);
        edgeColors.setXYZ(2 * i, color.r, color.g, color.b);
        edgeColors.setXYZ(2 * i + 1, color.r, color.g, color.b);
      }
    }
    // A forecast can change even when camera and growth are stationary.
    const recolor = contacts || themeChanged || playing || active?.size || next;
    if (recolor && !fronts) {
      playing = Boolean(active?.size || next);
      let dirty = false;
      for (let j = 0; j < indices.length; j++) {
        const i = indices[j];
        const selected = i === next?.node && i >= trace.roots;
        const level = i < trace.roots ? 0 : Math.max(active?.get(i) ?? 0, selected ? preview : 0);
        const layer = selected ? 2 : level > 0 || (individual && focused[j]) ? 1 : 0;
        // The drawn silhouette controls color even during a forecast,
        // a pause or reduced motion.
        // A trace inspected before the first frame has no camera mask.
        const contact = contacts ? Number(contacts.has(j)) : -1;
        if (!themeChanged && levels[j] === level && priority.getX(j) === layer &&
            colored[j] === contact) continue;
        colored[j] = contact;
        priority.setX(j, layer);
        levels[j] = level;
        displayColor(signals[i], dark, color, trace.colorRange);
        if (focused?.[j]) color.lerp(strike.setHex(dark ? white : charcoal), 0.65);
        // Every spectral bud has a luminous body, including resting ones.
        // Keep selected and active silhouettes distinct from that glow.
        const emitter = light.emitters[j];
        if (emitter && !focused?.[j]) {
          strikeColor(signals[i], trace.colorRange, dark, strike);
          const amplitude = Math.sqrt(emitter.steady);
          color.lerp(strike, amplitude / (1 + amplitude));
        }
        const bodyLevel = contacts ? contact : level;
        if (bodyLevel) {
          strikeColor(signals[i], trace.colorRange, dark, strike);
          const wave = light.fields[j]?.source;
          if (wave) {
            // A cancelled emitter still has its colored, pickable body.
            const power = exposure(wave[0] ** 2 + wave[1] ** 2);
            strike.multiplyScalar(0.25 + 0.75 * Math.min(1, power));
            if (power > 1) strike.lerp(colorWhite, 0.55 * (power - 1));
          }
          color.lerp(strike, bodyLevel);
        }
        color.toArray(pointColors.array, j * 3);
        if (!contact) neutral(pointColors.array, j * 3);
        dirty = true;
      }
      if (dirty) pointColors.needsUpdate = priority.needsUpdate = true;
    }
    const { changed, animating } = fronts ? light.restore(fronts, hue, themeChanged, !!indirect)
      : light.update(levels, hue, themeChanged, reduced ? Infinity : delta, last.end, Boolean(contacts), defer);
    if (defer) return animating;
    const mask = !indirect && contacts && projection.maskWire;
    if (mask) for (const i of light.lit) {
      mask(edges.attributes.position.array, 6 * i, edgeColors.array, 8 * i);
      mask(edges.attributes.position.array, 6 * i + 3, edgeColors.array, 8 * i + 4);
    }
    if (changed || (mask && light.lit.size)) colors.needsUpdate = edgeColors.needsUpdate = true;
    links?.shade(dark, light.lights, changed, mask);
    return animating;
  }
  const tip = new Float32Array(6), handles = new Float32Array(6);
  function move(cut, flow, defer) {
    const changed = defer !== last?.defer || flow !== last?.flow || flow?.version !== last?.version;
    if (!changed && cut.time === last?.time) return;
    const direct = defer && cut.complete === cut.edges && flow.offsets;
    if (changed && flow && !direct) (mapped ??= mappedCurves(trace)).refresh(flow);
    if (!defer) wires.update(cut, flow ? mapped.read : undefined, changed);
    quads.instanceCount = cut.edges;
    const current = { begin: pointCount(cut.complete), end: pointCount(cut.edges),
      time: cut.time, flow, defer, version: flow?.version };
    if (changed) {
      if (direct) {
        for (let j = 0; j < trace.roots; j++) {
          const p = trace.nodes[j].position, k = 3 * j;
          position.setXYZ(j, p[0] + direct[k], p[1] + direct[k + 1], p[2] + direct[k + 2]);
        }
      } else if (flow) position.array.set(mapped.positions.subarray(0, 3 * trace.roots));
      else for (let j = 0; j < trace.roots; j++) position.array.set(trace.nodes[j].position, 3 * j);
    }
    if (!defer) links?.move(cut.time, changed, position.array);
    // Read terminal points directly from the final (possibly cut) curves.
    function attach(begin, end) {
      for (let j = begin; j < end; j++)
        position.copyAt(j, edges.attributes.position, 2 * (indices[j] - trace.roots) + 1);
    }
    // During parallel shading the simulation only needs the actual terminal
    // positions for framing and contact. Cut partial cubics identically.
    if (defer) {
      for (let j = trace.roots; j < current.end; j++) {
        const k = 3 * indices[j];
        if (direct) {
          const p = trace.nodes[indices[j]].position;
          position.setXYZ(j, p[0] + direct[k], p[1] + direct[k + 1], p[2] + direct[k + 2]);
        } else if (j < current.begin) position.setXYZ(j, mapped.positions[k], mapped.positions[k + 1], mapped.positions[k + 2]);
        else {
          writeCurve(mapped.read(indices[j] - trace.roots), cut.growth, tip, handles, 0);
          position.setXYZ(j, tip[3], tip[4], tip[5]);
        }
      }
    } else if (changed) attach(trace.roots, indices.length);
    else {
      if (last) attach(last.begin, last.end);
      attach(current.begin, current.end);
    }
    if (last) for (let j = last.begin; j < last.end; j++) diameter.setX(j, size(indices[j]));
    for (let j = current.begin; j < current.end; j++) diameter.setX(j, size(indices[j], cut.growth));
    // The zero markers have their own draw range.
    points.setDrawRange(trace.roots, current.end - trace.roots);
    markChanges(position, 3, last, current, changed);
    markChanges(diameter, 1, last, current, last?.defer && !defer);
    projection.invalidate();
    last = current;
  }
  // Both renderers use the same camera for lensing, picking, contact,
  // lighting and drawing. move() caches this geometry for update().
  function prepare(frame, camera, cut, scale, flow, defer = false) {
    const metric = flow?.opticalField?.(cut) ?? flow?.gravityAt?.(cut);
    if (frame.follow) {
      move(cut, flow, defer);
      scale = frame.follow(camera, points, frame);
    }
    // Use at most half a CSS pixel and at most one physical pixel.
    const wireWidth = 1 / Math.max(2, frame.devicePixelRatio ?? frame.ratio ?? 1);
    const wireOpacity = (frame.wireOpacity ?? 0.5) * (frame.diskThickness ?? 1);
    const unit = projection.frame(frame.width, frame.height, camera, scale, metric, frame.focusCircle?.pixels, wireWidth);
    const surfaces = sphereSilhouettes(frame);
    return { metric, scale, unit, wireWidth, wireOpacity, surfaces };
  }
  return { edges, quads, links, points, light, prepare, update, illuminate, casts, projection, position: budPosition,
    get contacts() { return projection.contacts; },
    get contrast() { return contrast; },
    dispose() { edges.dispose(); quads.dispose(); links?.dispose(); points.dispose(); } };
}

// Expand the projected curve in drawing-buffer pixels, adding half a
// pixel on either side for edge coverage. clip.w and gl_FragCoord.w
// keep the distance linear across the strip at every camera depth.
function branchMaterial(viewportPixels, optics, bridge) {
  return new ShaderMaterial({
    defines: bridge ? { BRIDGE: bridgeDivisions } : {},
    vertexColors: true, transparent: true, depthWrite: false,
    uniforms: { ...optics.uniforms, ...bridge?.uniforms, viewportPixels: { value: viewportPixels }, profile: { value: null } },
    vertexShader: `
      ${lensVertex}
      ${wireShading}
      varying float wireDistance;
      uniform vec2 viewportPixels;
      uniform float wireOpacity, wireWidth;
      attribute vec3 branchStart, control1, control2, branchEnd;
      attribute vec4 endColor;
      #ifdef BRIDGE
        attribute float profileIndex;
        uniform highp sampler2D profile;
        ${bridgeVertex}
      #else
        ${zeroVertex}
        attribute float rootStart;
        attribute vec4 ambientStart, ambientEnd;
      #endif
      varying vec4 ink;
      void main() {
        #ifdef BRIDGE
          // Lit bridges are drawn by their spans. Cull transparent
          // parents before evaluating the lens or ambient light.
          if (color.a == 0.0 && endColor.a == 0.0) {
            gl_Position = vec4(2., 2., 2., 1.);
            wireDistance = 0.0;
            ink = vec4(0.0);
            return;
          }
        #endif
        float t = position.x;
        vec3 middle = mix(control1, control2, t);
        vec3 a = mix(mix(branchStart, control1, t), middle, t);
        vec3 b = mix(middle, mix(control2, branchEnd, t), t);
        vec3 tangent = b - a;
        if (dot(tangent, tangent) < 1e-16) tangent = branchEnd - branchStart;
        vec3 world = mix(a, b, t);
        vec3 vertex = apparent(world, tangent);
        vec4 clip = projectionMatrix * modelViewMatrix * vec4(vertex, 1.0);
        vec4 delta = projectionMatrix * modelViewMatrix * vec4(tangent, 0.0);
        vec2 axis = delta.xy * clip.w - clip.xy * delta.w;
        #ifndef BRIDGE
          // Move the projected start and its first handle together.
          // The cubic weight has zero slope at both joints. The tangent
          // above is one third of the derivative, hence 2t(t-1) below.
          if (rootStart > 0.5 && zeroView.z > 0.0 && t < 1.0) {
            vec3 unused = vec3(0.);
            vec3 root = apparent(branchStart, unused);
            vec4 start = projectionMatrix * modelViewMatrix * vec4(root, 1.);
            vec2 anchor = zeroPosition(root);
            vec2 shift = anchor - start.xy / start.w;
            axis += shift * (2. * t * (t - 1.) * clip.w * clip.w);
            clip.xy = t == 0. ? anchor * clip.w : clip.xy + shift * (1. - smoothstep(0., 1., t)) * clip.w;
          }
        #endif
        axis *= viewportPixels;
        vec2 side = vec2(-axis.y, axis.x) / max(length(axis), 1e-7);
        wireDistance = position.y * .5 * (wireWidth + 1.) * clip.w;
        clip.xy += 2. * wireDistance * side / viewportPixels;
        gl_Position = clip;
        if (aperture.w > 0.0)
          ink = mix(endpointInk(color, branchStart), endpointInk(endColor, branchEnd), t);
        else ink = mix(color, endColor, t);
        #ifdef BRIDGE
          int k = int(profileIndex) * (BRIDGE + 1) + int(t * float(BRIDGE) + 0.5);
          int width = textureSize(profile, 0).x;
          vec3 extent = max(max(abs(branchStart), abs(branchEnd)), max(abs(control1), abs(control2)));
          bool local = lattice.w > 0.0 && all(lessThan(extent, vec3(interior)));
          vec4 ambient = local ? bridgeLight(world) : texelFetch(profile, ivec2(k % width, k / width), 0);
        #else
          vec4 ambient = mix(ambientStart, ambientEnd, t);
        #endif
        vec3 irradiance = vec3(0.18) + ambient.yzw;
        ink.rgb *= irradiance / max(max(irradiance.r, irradiance.g), irradiance.b);
        float y = dot(ink.rgb, vec3(0.2126, 0.7152, 0.0722));
        #ifdef BRIDGE
          ink.rgb = vec3(mix(${redFloor}, 1.0, y), vec2(${redHighlight} * y));
        #else
          ink.rgb = vec3(y);
        #endif
        ink.a *= ambient.x * wireOpacity;
      }`,
    fragmentShader: `
      varying vec4 ink;
      varying float wireDistance;
      uniform float wireWidth;
      void main() {
        float d = abs(wireDistance * gl_FragCoord.w);
        // A subpixel line can cover only its own width of a pixel.
        float coverage = clamp(.5 * (wireWidth + 1.) - d, 0., wireWidth);
        gl_FragColor = sRGBTransferOETF(vec4(ink.rgb, ink.a * coverage));
      }`,
  });
}

// The camera projects the center. The sprite diameter is in screen
// pixels, while optical depth still uses the original bud diameter.
function budMaterial(optics) {
  return new ShaderMaterial({
    vertexColors: true, transparent: true, depthWrite: true,
    uniforms: { ...optics.uniforms, unit: { value: 1 }, whitePoint: { value: 0 } },
    vertexShader: `
      ${lensVertex}
      uniform float unit, whitePoint;
      attribute float diameter, priority;
      attribute vec3 emission, radiance, ambient;
      varying vec3 source;
      varying float opticalDepth;
      varying float pixelDiameter;
      void main() {
        source = whitePoint > 0.0 ? emission + color * (ambient + radiance) : color;
        opticalDepth = diameter / ${referenceDiameter};
        vec3 tangent = vec3(0.0);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(apparent(position, tangent), 1.0);
        pixelDiameter = diameter * unit;
        gl_PointSize = pixelDiameter;
        if (priority > 0.0 && abs(gl_Position.z) <= gl_Position.w)
          gl_Position.z = priority == 2.0 ? -gl_Position.w : 0.5 * (gl_Position.z - gl_Position.w);
      }`,
    fragmentShader: volumeFragment,
  });
}

// Snapshot the camera at draw time. Canvas paints these same silhouettes,
// while WebGL needs the CPU projection for picking and predictions.
function budProjection(points, indices) {
  const matrix = new Matrix4(), point = new Vector4();
  const dots = [], pool = [];
  let width, height, unit, wireRadius, triggerRadius, contacts, changed = false;
  let field, lens, view;
  const shift = [0, 0, 0];
  function frame(w, h, camera, scale, gravity, radius, wireWidth = 0.5, deflection) {
    if (field !== gravity) {
      field = gravity;
      lens = field && createLens(field, lightSpeed);
    }
    if (deflection) lens.data.set(deflection);
    else lens?.update(camera);
    width = w;
    height = h;
    triggerRadius = radius ?? circleRadius({ width, height }, camera, scale);
    wireRadius = wireWidth / 2;
    contacts ??= new Set();
    // Keep the opening view's approximate size (3 CSS pixels for a
    // mean bud on a 520px canvas). Only a resize changes this scale.
    unit = Math.max(2, Math.min(3.4, Math.min(width, height) / 260));
    view = camera.matrixWorldInverse;
    matrix.multiplyMatrices(camera.projectionMatrix, view);
    changed = true;
    return unit;
  }
  function project(out, array, offset, zero) {
    const x = array[offset], y = array[offset + 1], z = array[offset + 2];
    if (lens) {
      lens.offset(x, y, z, shift);
      out.set(x + shift[0], y + shift[1], z + shift[2], 1);
    } else out.set(x, y, z, 1);
    if (zero) return projectZero(out, view, zero);
    out.applyMatrix4(matrix);
    out.x = (1 + out.x / out.w) * width / 2;
    out.y = (1 - out.y / out.w) * height / 2;
  }
  function invalidate() {
    if (contacts) changed = true;
  }
  // Evaluate endpoints using the visible stroke radius after interference.
  // Worker frames perform this color-only test in the vertex shader.
  function maskWire(xyz, j, rgba, k) {
    project(point, xyz, j);
    if (!triggerRadius || point.w <= 0 || Math.abs(point.z) > point.w ||
        !touches(point.x - width / 2, point.y - height / 2, wireRadius, triggerRadius)) neutral(rgba, k);
  }
  function visible() {
    if (!changed) return dots;
    changed = false;
    dots.length = 0;
    contacts.clear();
    const { start, count } = points.drawRange;
    const { position, diameter } = points.attributes;
    for (let i = start; i < start + count; i++) {
      project(point, position.array, i * 3);
      const { x, y, z, w } = point;
      // WebGL clips a point primitive at its center, before rasterization.
      if (w <= 0 || Math.abs(z) > w || x < 0 || y < 0 || x > width || y > height) continue;
      // Use the same CSS silhouette for Canvas, picking and contact.
      const radius = diameter.getX(i) * unit / 2;
      if (!(radius > 0)) continue;
      const dot = pool[dots.length] ??= {};
      dot.i = i;
      dot.node = indices[i];
      dot.x = x;
      dot.y = y;
      dot.radius = radius;
      dot.depth = z / w;
      dots.push(dot);
      if (triggerRadius && touches(x - width / 2, y - height / 2, radius, triggerRadius)) contacts.add(i);
    }
    return dots;
  }
  function depth(dot) {
    const priority = points.attributes.priority.getX(dot.i);
    if (priority === 2) return -1;
    return priority ? (dot.depth - 1) / 2 : dot.depth;
  }
  function pick(x, y, padding = 0) {
    if (!(x >= 0 && x < width && y >= 0 && y < height)) return;
    let nearest, distance = padding;
    for (const dot of visible()) {
      // An exact hit beats padding. Where silhouettes overlap, the
      // frontmost one wins, with later draws winning equal depths.
      const gap = Math.max(0, Math.hypot(x - dot.x, y - dot.y) - dot.radius);
      if (gap > distance || (gap === distance && nearest && depth(dot) > depth(nearest))) continue;
      distance = gap;
      nearest = dot;
    }
    if (nearest) return indices[nearest.i];
  }
  return { frame, project, visible, pick, depth, invalidate, maskWire,
    get triggerRadius() { return triggerRadius; }, get lens() { return lens; }, get contacts() { return contacts; } };
}

function wireRenderer(canvas, context, trace, focusPrime, FrameWorker) {
  const renderer = new WebGLRenderer({ canvas, context });
  // Both renderers leave the paper visible between branches.
  renderer.setClearColor(0, 0);
  const scene = new Scene();
  const grid = bridgeLighting(context);
  const drawing = drawingGeometry(trace, focusPrime, grid);
  // Use straight vertex alpha. A translucent wire must not occlude
  // the other wires passing behind it.
  const viewportPixels = new Vector2(), optics = lensMaterial();
  const spheres = sphereLayers(scene, optics, trace.roots);
  // Both geometry buffers share the immutable pigment for the current theme.
  const pigment = new InstancedInterleavedBuffer(drawing.light.rest, 8);
  const baseInk = new InterleavedBufferAttribute(pigment, 4, 0);
  drawing.quads.setAttribute('baseInk', baseInk);
  optics.uniforms.aperture = { value: new Vector4() };
  optics.uniforms.wireWidth = { value: 1 };
  optics.uniforms.wireOpacity = { value: 1 };
  const edges = new Mesh(drawing.quads, branchMaterial(viewportPixels, optics));
  const buds = new Points(drawing.points, budMaterial(optics));
  // Composite the transparent filaments before the luminous volumes,
  // as in Canvas. Keep the depth buffer for overlapping bud silhouettes.
  buds.renderOrder = 1;
  // Partial generations change the bounds of both geometries.
  edges.frustumCulled = buds.frustumCulled = false;
  let links, spans;
  if (drawing.links) {
    links = new Mesh(drawing.links.quads, branchMaterial(viewportPixels, optics, grid));
    spans = new Mesh(drawing.links.spans, branchMaterial(viewportPixels, optics, grid));
    links.material.uniforms.profile.value = links.geometry.userData.profile;
    links.frustumCulled = spans.frustumCulled = false;
    links.renderOrder = spans.renderOrder = -1;
    scene.add(links, spans);
  }
  const emitters = pointLights();
  // The custom materials already consume the integrated light. Traversing
  // thousands of PointLights again in Three's standard lighting pass is redundant.
  scene.add(edges, buds);
  let width, height, ratio, theme, time, pool, output, submitted, displayed = drawing;
  let rewinding = false;
  const count = Math.min(7, (globalThis.navigator?.hardwareConcurrency ?? 2) - 2);
  function startPool() {
    const { nodes, limbs, votes, bridges, roots, weightUnit, quantizedMass, colorRange, buds, positions } = trace;
    pool = framePool(FrameWorker, count, { focusPrime, limit: grid.limit,
      trace: { nodes, limbs, votes, bridges, roots, weightUnit, quantizedMass, colorRange, buds, positions } });
  }
  function present(model, camera, { unit, wireWidth, wireOpacity, surfaces }, peak) {
    displayed = model;
    edges.geometry = model.quads;
    buds.geometry = model.points;
    spheres.update(model.points, surfaces, width, height, ratio);
    optics.uniforms.wireOpacity.value = wireOpacity;
    optics.uniforms.wireWidth.value = wireWidth * ratio;
    const radius = model.projection.triggerRadius;
    optics.uniforms.aperture.value.set(width / 2, height / 2, radius ? (radius + wireWidth / 2) ** 2 : 0,
      Number(model === output));
    buds.material.uniforms.unit.value = unit * ratio;
    if (spans) {
      links.geometry = model.links.quads;
      spans.geometry = model.links.spans;
      links.material.uniforms.profile.value = links.geometry.userData.profile;
      spans.visible = spans.geometry.instanceCount > 0;
      if (spans.visible) spans.material.uniforms.profile.value = spans.geometry.userData.profile;
    }
    buds.material.uniforms.whitePoint.value = peak ?? whitePoint(model.points.attributes, model.projection.visible());
    optics.update(model.projection.lens);
    renderer.render(scene, camera);
    submitted = true;
  }
  // Submit the last completed image before starting the next fluid step
  // so the GPU and solver can run concurrently within this refresh.
  function begin(frame, cut, flow, paused) {
    submitted = false;
    const resized = width !== frame.width || height !== frame.height || ratio !== frame.ratio;
    if (resized) {
      ({ width, height, ratio } = frame);
      renderer.setPixelRatio(ratio);
      renderer.setSize(width, height, false);
      viewportPixels.set(context.drawingBufferWidth, context.drawingBufferHeight);
    }
    // An inspection, replay or resize must take effect immediately. A
    // reply from before the interruption cannot overwrite that frame.
    const rewind = cut.time < time;
    const continuous = !resized && !paused && !frame.reduced && theme === frame.dark &&
      frame.delta > 0 && (!rewind || rewinding) && flow?.opticalField;
    rewinding = rewind;
    if (theme !== frame.dark) pigment.needsUpdate = true;
    theme = frame.dark;
    time = cut.time;
    if (continuous && !pool && FrameWorker && count >= 2 && grid.limit) startPool();
    const parallel = Boolean(continuous && pool?.ready && !pool.busy());
    if (!parallel) pool?.clear();
    else {
      const next = pool.take();
      if (next) {
        if (!output) {
          output = drawingGeometry(trace, focusPrime);
          output.quads.setAttribute('baseInk', baseInk);
        }
        unpack(output, next.packet, grid);
        projectFrame(output, next.camera, next.settings.metric, next.packet);
        present(output, next.camera, next.settings, next.packet.peak);
      }
    }
    return parallel;
  }
  return {
    gl: context, begin,
    get submitted() { return submitted; },
    get pipelined() { return pool?.ready; },
    busy: () => pool?.busy(),
    pick: (...args) => displayed.projection.pick(...args),
    visible: () => displayed.projection.visible(),
    position: (...args) => displayed.position(...args),
    draw(frame, camera, cut, scale, flow, active, onProject, paused, parallel = begin(frame, cut, flow, paused)) {
      const settings = drawing.prepare(frame, camera, cut, scale, flow, parallel);
      let forecast;
      const contacts = parallel && onProject ? (dots, mask) => (forecast = onProject(dots, mask)) : onProject;
      const animating = drawing.update(cut, frame.dark, flow, active, contacts,
        frame.reduced || paused, frame.delta, parallel);
      if (parallel) {
        if (pool.submit({ camera: camera.clone(), settings },
          buffers => snapshot(drawing, frame, camera, cut, flow, settings, buffers))) return true;
        // Worker startup or transfer failure. Rebuild without advancing time.
        drawing.update(cut, frame.dark, flow, active, () => forecast, false, 0);
      }
      emitters.update(drawing, frame.dark, width, height, camera, settings.metric);
      present(drawing, camera, settings);
      return animating;
    },
    dispose() {
      pool?.dispose();
      spheres.dispose();
      output?.dispose();
      emitters.dispose();
      drawing.dispose();
      edges.material.dispose();
      grid.dispose();
      optics.dispose();
      links?.material.dispose();
      spans?.material.dispose();
      buds.material.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}

// Batch only edges with identical ink and opacity in Canvas 2D.
function paintGroups({ light }) {
  const groups = new Map();
  const color = new Color();
  for (let i = 0; i < light.rest.length / 4; i += 2) {
    const ink = color.fromArray(light.rest, i * 4).getStyle();
    const alpha = light.rest[i * 4 + 3];
    const key = ink + '/' + alpha;
    if (!groups.has(key)) groups.set(key, { ink, alpha, indices: [] });
    groups.get(key).indices.push(i);
  }
  return groups;
}

export function projectedRenderer(canvas, trace, focusPrime) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('A canvas rendering context is required');
  const drawing = drawingGeometry(trace, focusPrime);
  const { edges, points, quads, links } = drawing;
  const emitters = pointLights();
  const source = [0, 0, 0], vertex = [0, 0, 0];
  const xyz = edges.attributes.position.array;
  const handles = quads.attributes.control1.data.array;
  const { project, visible, pick, depth } = drawing.projection;
  const color = new Color();
  const a = new Vector4(), b = new Vector4(), c = new Vector4(), d = new Vector4();
  let theme, paint;
  return {
    pick, visible, position: drawing.position,
    draw(frame, camera, cut, scale, flow, active, onProject, paused) {
      const { width, height, ratio, dark, reduced } = frame;
      const w = Math.round(width * ratio), h = Math.round(height * ratio);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, width, height);
      const { metric, wireWidth, wireOpacity, surfaces } = drawing.prepare(frame, camera, cut, scale, flow);
      if (surfaces) paintSurfaces(ctx, surfaces);
      const animating = drawing.update(cut, dark, flow, active, onProject, reduced || paused, frame.delta);
      emitters.update(drawing, dark, width, height, camera, metric);
      const spatial = drawing.light.restingVolume > 0;
      const peak = whitePoint(points.attributes, visible());
      if (theme !== dark) {
        theme = dark;
        paint = paintGroups(drawing);
      }
      ctx.lineWidth = wireWidth;
      const pad = wireWidth / 2 + 1 / ratio;
      function curve(xyz, handles, offset, mesh = quads) {
        project(a, xyz, offset);
        if (mesh !== quads && drawing.projection.lens) {
          ctx.moveTo(a.x, a.y);
          for (let k = 1; k <= bridgeDivisions; k++) {
            const t = k / bridgeDivisions, u = 1 - t;
            for (let j = 0; j < 3; j++) {
              const m = offset + j;
              vertex[j] = u * u * u * xyz[m] + 3 * u * u * t * handles[m] +
                3 * u * t * t * handles[m + 3] + t * t * t * xyz[m + 3];
            }
            project(d, vertex, 0);
            ctx.lineTo(d.x, d.y);
          }
          return true;
        }
        project(b, handles, offset);
        project(c, handles, offset + 3);
        project(d, xyz, offset + 3);
        // Canvas takes an ordinary cubic. Scale its handles by the
        // clip-weight ratios to match both projected endpoint tangents.
        const dx = (b.x - a.x) * b.w / a.w, dy = (b.y - a.y) * b.w / a.w;
        if (surfaces && mesh === quads && quads.attributes.rootStart.getX(offset / 6))
          project(a, xyz, offset, surfaces.zero);
        const bx = a.x + dx, by = a.y + dy;
        const cx = d.x + (c.x - d.x) * c.w / d.w, cy = d.y + (c.y - d.y) * c.w / d.w;
        if (Math.max(a.x, bx, cx, d.x) < -pad || Math.min(a.x, bx, cx, d.x) > width + pad ||
            Math.max(a.y, by, cy, d.y) < -pad || Math.min(a.y, by, cy, d.y) > height + pad) return false;
        ctx.moveTo(a.x, a.y);
        ctx.bezierCurveTo(bx, by, cx, cy, d.x, d.y);
        return true;
      }
      function paintLight(i, rgba, mesh) {
        const light = mesh.attributes.ambientStart.data;
        const at = i * light.stride, steps = spatial ? light.stride / 4 - 1 : 1;
        const j = 8 * i;
        const lo = rgba[j + 3], hi = rgba[j + 7];
        const ink = k => {
          const t = k / steps, u = 1 - t;
          const m = at + 4 * k, f = light.array;
          const alpha = (u * lo + t * hi) * f[m];
          const r = 0.18 + f[m + 1], g = 0.18 + f[m + 2], b = 0.18 + f[m + 3];
          const peak = Math.max(r, g, b);
          color.setRGB((u * rgba[j] + t * rgba[j + 4]) * r / peak,
            (u * rgba[j + 1] + t * rgba[j + 5]) * g / peak,
            (u * rgba[j + 2] + t * rgba[j + 6]) * b / peak);
          return '#' + wireInk(color, mesh !== quads).getHexString() +
            Math.round(255 * alpha).toString(16).padStart(2, '0');
        };
        ctx.globalAlpha = wireOpacity;
        if (a.x === d.x && a.y === d.y) ctx.strokeStyle = ink(0);
        else {
          const ramp = ctx.createLinearGradient(a.x, a.y, d.x, d.y);
          for (let k = 0; k <= steps; k++) ramp.addColorStop(k / steps, ink(k));
          ctx.strokeStyle = ramp;
        }
        ctx.stroke();
      }
      if (links) {
        for (let i = 0; i < links.quads.instanceCount; i++) {
          if (links.profiles[i]) continue;
          ctx.beginPath();
          if (!curve(links.positions, links.handles, i * 6, links.quads)) continue;
          if (spatial) paintLight(i, links.rgba, links.quads);
          else {
            ctx.strokeStyle = wireInk(color.fromArray(links.rgba, 8 * i), true).getStyle();
            ctx.globalAlpha = links.rgba[8 * i + 3] * wireOpacity;
            ctx.stroke();
          }
        }
        const { branchStart, control1, color: spanColor } = links.spans.attributes;
        for (let i = 0; i < links.spans.instanceCount; i++) {
          ctx.beginPath();
          if (curve(branchStart.data.array, control1.data.array, i * 6, links.spans))
            paintLight(i, spanColor.data.array, links.spans);
        }
      }
      for (const { ink, alpha: baseAlpha, indices } of paint.values()) {
        if (indices[0] >= edges.drawRange.count) break;
        const alpha = baseAlpha * wireOpacity;
        ctx.strokeStyle = ink;
        ctx.globalAlpha = alpha;
        if (spatial) {
          const local = quads.attributes.ambientStart.data.array;
          for (const i of indices) {
            if (i >= edges.drawRange.count) break;
            if (drawing.light.lit.has(i / 2) || drawing.casts.has(i / 2)) continue;
            ctx.beginPath();
            if (!curve(xyz, handles, i * 3)) continue;
            const j = 4 * i, lo = alpha * local[j], hi = alpha * local[j + 4];
            // Skip a gradient only when both ends have neutral reflectance
            // and their difference is below one display code value.
            const tinted = local[j + 1] !== local[j + 2] || local[j + 2] !== local[j + 3] ||
              local[j + 5] !== local[j + 6] || local[j + 6] !== local[j + 7];
            if (tinted || Math.abs(lo - hi) > 1 / 255) {
              paintLight(i / 2, edges.attributes.color.array, quads);
              ctx.strokeStyle = ink;
            } else {
              ctx.globalAlpha = (lo + hi) / 2;
              ctx.stroke();
            }
          }
          continue;
        }
        ctx.beginPath();
        // The cubic stays inside its control hull. Preserve the original
        // paint batches and allow for stroke width and antialiasing.
        let count = 0, dirty = false;
        for (const i of indices) {
          if (i >= edges.drawRange.count) break;
          if (drawing.light.lit.has(i / 2) || drawing.casts.has(i / 2)) continue;
          if (count++ % 128 === 0 && dirty) {
            ctx.stroke();
            ctx.beginPath();
            dirty = false;
          }
          if (curve(xyz, handles, i * 3)) dirty = true;
        }
        if (dirty) ctx.stroke();
      }
      for (const group of [drawing.light.lit, drawing.casts]) for (const i of group) {
        ctx.beginPath();
        if (curve(xyz, handles, i * 6)) paintLight(i, edges.attributes.color.array, quads);
      }
      ctx.globalAlpha = 1;
      if (surfaces) paintZeros(ctx, drawing, a, surfaces.zero);
      for (const { i, x, y, radius } of visible().sort((a, b) => depth(b) - depth(a))) {
        if (peak > 0) {
          const diameter = points.attributes.diameter.getX(i);
          sourceAt(points.attributes, i, source);
          // Reconstruct the same chord integral at pixel spacing. Every
          // stop stays inside the sphere, with no light painted beyond it.
          const ramp = ctx.createRadialGradient(x, y, 0, x, y, radius);
          const steps = Math.ceil(radius * ratio);
          const axis = Math.min(1, Math.hypot(x * ratio % 1 - 0.5, y * ratio % 1 - 0.5) / (radius * ratio));
          ramp.addColorStop(axis, '#' + volumeColor(source, diameter, 0, peak, color).getHexString());
          for (let k = 1; k <= steps; k++) {
            const b = k / steps;
            if (b > axis) ramp.addColorStop(b, '#' + volumeColor(source, diameter, b, peak, color).getHexString());
          }
          ctx.fillStyle = ramp;
        } else {
          color.fromBufferAttribute(points.attributes.color, i);
          ctx.fillStyle = '#' + color.setScalar(luminance(color.r, color.g, color.b)).getHexString();
        }
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, 2 * Math.PI);
        ctx.fill();
      }
      return animating;
    },
    dispose() { emitters.dispose(); drawing.dispose(); },
  };
}

export function createRenderer(canvas, trace, focusPrime, FrameWorker) {
  const context = canvas.getContext('webgl2', { antialias: false, alpha: true, depth: true });
  return context ? wireRenderer(canvas, context, trace, focusPrime, FrameWorker) : projectedRenderer(canvas, trace, focusPrime);
}

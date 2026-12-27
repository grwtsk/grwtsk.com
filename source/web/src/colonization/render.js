import {
  BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, InstancedBufferAttribute,
  InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute,
  Mesh, Points, Scene, ShaderMaterial, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { branchSignals, charcoal, displayColor, white } from './signals.js';

// Seeking only affects the previous and current partial generations.
// The complete vertices between them already occupy their final positions.
function markChanges(buffer, stride, previous, current) {
  buffer.clearUpdateRanges();
  for (const span of [previous, current]) {
    if (span && span.end > span.begin)
      buffer.addUpdateRange(stride * span.begin, stride * (span.end - span.begin));
  }
  if (buffer.updateRanges.length) buffer.needsUpdate = true;
}

// One pair of endpoints per actual growth step. The only vertices
// that change are those entering or leaving a partial generation.
export function wireGeometry(limbs) {
  const geometry = new BufferGeometry();
  const xyz = new Float32Array(6 * limbs.length);
  const position = new BufferAttribute(xyz, 3).setUsage(DynamicDrawUsage);
  const endpoints = new InstancedInterleavedBuffer(xyz, 6).setUsage(DynamicDrawUsage);
  geometry.setAttribute('position', position);
  geometry.setDrawRange(0, 0);
  limbs.forEach(({ start, end }, i) => {
    xyz.set(start, 6 * i);
    xyz.set(end, 6 * i + 3);
  });
  let last;
  function update(cut) {
    if (cut.time === last?.time) return;
    // Restore only last frame's moving vertices. All others are already
    // correct, including after a seek past many generations in either direction.
    if (last) for (let i = last.begin; i < last.end; i++)
      xyz.set(limbs[i].end, 6 * i + 3);
    for (let i = cut.complete; i < cut.edges; i++) {
      const limb = limbs[i];
      for (let j = 0; j < 3; j++)
        xyz[6 * i + 3 + j] = limb.start[j] + (limb.end[j] - limb.start[j]) * cut.growth;
    }
    const current = { begin: cut.complete, end: cut.edges, time: cut.time };
    markChanges(position, 6, last, current);
    markChanges(endpoints, 6, last, current);
    geometry.setDrawRange(0, cut.edges * 2);
    last = current;
  }
  return { geometry, endpoints, update };
}

// One quad per edge. The two views of each interleaved buffer share the
// original centerline and RGBA arrays with the Canvas 2D projection.
function branchQuads(endpoints, colors, widths) {
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([
    0, -1, 0,  1, -1, 0,  0, 1, 0,  1, 1, 0,
  ]), 3));
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  geometry.setAttribute('branchStart', new InterleavedBufferAttribute(endpoints, 3, 0));
  geometry.setAttribute('branchEnd', new InterleavedBufferAttribute(endpoints, 3, 3));
  geometry.setAttribute('color', new InterleavedBufferAttribute(colors, 4, 0));
  geometry.setAttribute('endColor', new InterleavedBufferAttribute(colors, 4, 4));
  geometry.setAttribute('branchWidth', widths);
  geometry.instanceCount = 0;
  return geometry;
}

// The same buffers drive both projections. An edge carries its child's
// accumulated signal. Only roots and terminal nodes have point geometry.
export function drawingGeometry(trace) {
  const signals = branchSignals(trace);
  const wires = wireGeometry(trace.limbs);
  const edges = wires.geometry;
  const points = new BufferGeometry();
  const indices = [];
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
  const colors = new InstancedInterleavedBuffer(edgeColors.array, 8);
  const widths = new InstancedBufferAttribute(new Float32Array(trace.limbs.length), 1);
  const quads = branchQuads(wires.endpoints, colors, widths);
  for (let i = 0; i < trace.limbs.length; i++) {
    const fraction = maxWeight === minWeight ? 0.5
      : (signals[trace.roots + i].weight - minWeight) / (maxWeight - minWeight);
    const alpha = 0.13 + 0.74 * fraction;
    edgeColors.setW(2 * i, alpha);
    edgeColors.setW(2 * i + 1, alpha);
    widths.setX(i, 1 + 3 * fraction);
  }
  const pointColors = new BufferAttribute(new Float32Array(3 * indices.length), 3);
  edges.setAttribute('color', edgeColors);
  points.setAttribute('position', position);
  points.setAttribute('diameter', diameter);
  points.setAttribute('color', pointColors);
  // Area, not diameter, is proportional to collision-weighted mass.
  const size = i => i < trace.roots ? 1.5 : Math.sqrt(signals[i].weight / trace.weightUnit);
  function restore(j) {
    const i = indices[j];
    position.array.set(trace.nodes[i].position, j * 3);
    diameter.setX(j, size(i));
  }
  for (let j = 0; j < indices.length; j++) restore(j);

  function pointCount(edges) {
    let lo = trace.roots, hi = indices.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (indices[mid] < trace.roots + edges) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  let dark, last;
  const color = new Color();
  function update(cut, isDark) {
    if (dark !== isDark) {
      dark = isDark;
      for (let i = 0; i < trace.limbs.length; i++) {
        const signal = signals[trace.roots + i];
        displayColor(signal, dark, color, trace.colorRange);
        edgeColors.setXYZ(2 * i, color.r, color.g, color.b);
        edgeColors.setXYZ(2 * i + 1, color.r, color.g, color.b);
      }
      indices.forEach((i, j) =>
        displayColor(signals[i], dark, color, trace.colorRange).toArray(pointColors.array, 3 * j));
      colors.needsUpdate = edgeColors.needsUpdate = pointColors.needsUpdate = true;
    }
    if (cut.time === last?.time) return;
    wires.update(cut);
    quads.instanceCount = cut.edges;
    const current = { begin: pointCount(cut.complete), end: pointCount(cut.edges), time: cut.time };
    if (last) for (let j = last.begin; j < last.end; j++) restore(j);
    for (let j = current.begin; j < current.end; j++) {
      const i = indices[j];
      position.copyAt(j, edges.attributes.position, 2 * (i - trace.roots) + 1);
      diameter.setX(j, size(i) * cut.growth);
    }
    points.setDrawRange(0, current.end);
    markChanges(position, 3, last, current);
    markChanges(diameter, 1, last, current);
    last = current;
  }
  return { edges, quads, points, update, dispose() { edges.dispose(); quads.dispose(); points.dispose(); } };
}

// Extrude perpendicular to the projected centerline in CSS pixels. A
// half-width becomes a full width in normalized coordinates (span 2).
// Multiplication by clip.w cancels the perspective divide for this offset.
function branchMaterial() {
  return new ShaderMaterial({
    vertexColors: true, transparent: true, depthWrite: false,
    uniforms: { viewportCss: { value: new Vector2() } },
    vertexShader: `
      uniform vec2 viewportCss;
      attribute vec3 branchStart, branchEnd;
      attribute vec4 endColor;
      attribute float branchWidth;
      varying vec4 ink;
      void main() {
        vec4 a = projectionMatrix * modelViewMatrix * vec4(branchStart, 1.0);
        vec4 b = projectionMatrix * modelViewMatrix * vec4(branchEnd, 1.0);
        vec2 axis = (b.xy / b.w - a.xy / a.w) * viewportCss;
        vec2 side = vec2(-axis.y, axis.x) / max(length(axis), 1e-7);
        vec4 clip = mix(a, b, position.x);
        clip.xy += position.y * side * branchWidth * clip.w / viewportCss;
        gl_Position = clip;
        ink = mix(color, endColor, position.x);
      }`,
    fragmentShader: `
      varying vec4 ink;
      void main() {
        gl_FragColor = ink;
        #include <colorspace_fragment>
      }`,
  });
}

// A prime bud is a disk at a leaf, with diameter in screen units.
function budMaterial() {
  return new ShaderMaterial({
    vertexColors: true,
    uniforms: { unit: { value: 1 } },
    vertexShader: [
      'uniform float unit;',
      'attribute float diameter;',
      'varying vec3 rgb;',
      'void main() {',
      '  rgb = color;',
      '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
      '  gl_PointSize = diameter * unit;',
      '}',
    ].join('\n'),
    fragmentShader: [
      'varying vec3 rgb;',
      'void main() {',
      '  vec2 p = gl_PointCoord - 0.5;',
      '  if (dot(p, p) > 0.25) discard;',
      '  gl_FragColor = vec4(rgb, 1.0);',
      '  #include <colorspace_fragment>',
      '}',
    ].join('\n'),
  });
}

function unitSize(scale) {
  return Math.max(0.85, Math.min(3.4, scale / 118));
}

function wireRenderer(canvas, context, trace) {
  const renderer = new WebGLRenderer({ canvas, context, antialias: true });
  const scene = new Scene();
  const drawing = drawingGeometry(trace);
  // Use straight vertex alpha. A translucent wire must not occlude
  // the other wires passing behind it.
  const edges = new Mesh(drawing.quads, branchMaterial());
  const buds = new Points(drawing.points, budMaterial());
  // Partial generations change the bounds of both geometries.
  edges.frustumCulled = buds.frustumCulled = false;
  scene.add(edges, buds);
  let width, height, ratio;
  return {
    draw(frame, camera, cut, scale) {
      if (width !== frame.width || height !== frame.height || ratio !== frame.ratio) {
        ({ width, height, ratio } = frame);
        renderer.setPixelRatio(ratio);
        renderer.setSize(width, height, false);
        edges.material.uniforms.viewportCss.value.set(width, height);
      }
      renderer.setClearColor(frame.dark ? charcoal : white);
      buds.material.uniforms.unit.value = unitSize(scale) * ratio;
      drawing.update(cut, frame.dark);
      renderer.render(scene, camera);
    },
    dispose() {
      drawing.dispose();
      edges.material.dispose();
      buds.material.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}

// Batch only edges with identical ink, opacity and width in Canvas 2D.
function paintGroups({ edges, quads, points }) {
  const groups = new Map();
  const color = new Color();
  for (let i = 0; i < edges.attributes.color.count; i += 2) {
    const ink = color.fromBufferAttribute(edges.attributes.color, i).getStyle();
    const alpha = edges.attributes.color.getW(i);
    const width = quads.attributes.branchWidth.getX(i / 2);
    const key = ink + '/' + alpha + '/' + width;
    if (!groups.has(key)) groups.set(key, { ink, alpha, width, indices: [] });
    groups.get(key).indices.push(i);
  }
  const dots = Array.from({ length: points.attributes.color.count }, (_, i) =>
    color.fromBufferAttribute(points.attributes.color, i).getStyle());
  return { groups, dots };
}

export function projectedRenderer(canvas, trace) {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('A canvas rendering context is required');
  const drawing = drawingGeometry(trace);
  const point = new Vector3();
  const { edges, points } = drawing;
  let theme, paint;
  return {
    draw({ width, height, ratio, dark }, camera, cut, scale) {
      const w = Math.round(width * ratio), h = Math.round(height * ratio);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.fillStyle = dark ? '#1e1e1e' : '#fff';
      ctx.fillRect(0, 0, width, height);
      drawing.update(cut, dark);
      if (theme !== dark) {
        theme = dark;
        paint = paintGroups(drawing);
      }
      for (const { ink, alpha, width: lineWidth, indices } of paint.groups.values()) {
        if (indices[0] >= edges.drawRange.count) break;
        ctx.strokeStyle = ink;
        ctx.lineWidth = lineWidth;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        // Preserve the original paint batches as the camera moves. Reject
        // a segment only when both ends miss the same side of the view,
        // allowing for its half-width and one antialiasing pixel.
        const pad = lineWidth / 2 + 1 / ratio;
        let count = 0, dirty = false;
        for (const i of indices) {
          if (i >= edges.drawRange.count) break;
          if (count++ % 128 === 0 && dirty) {
            ctx.stroke();
            ctx.beginPath();
            dirty = false;
          }
          point.fromBufferAttribute(edges.attributes.position, i).project(camera);
          const x = (1 + point.x) * width / 2, y = (1 - point.y) * height / 2;
          point.fromBufferAttribute(edges.attributes.position, i + 1).project(camera);
          const u = (1 + point.x) * width / 2, v = (1 - point.y) * height / 2;
          if ((x < -pad && u < -pad) || (x > width + pad && u > width + pad) ||
              (y < -pad && v < -pad) || (y > height + pad && v > height + pad)) continue;
          ctx.moveTo(x, y);
          ctx.lineTo(u, v);
          dirty = true;
        }
        if (dirty) ctx.stroke();
      }
      ctx.globalAlpha = 1;
      const unit = unitSize(scale);
      for (let i = 0; i < points.drawRange.count; i++) {
        point.fromBufferAttribute(points.attributes.position, i).project(camera);
        const x = (1 + point.x) * width / 2, y = (1 - point.y) * height / 2;
        const radius = points.attributes.diameter.getX(i) * unit / 2;
        const pad = radius + 1 / ratio;
        if (x < -pad || x > width + pad || y < -pad || y > height + pad) continue;
        ctx.fillStyle = paint.dots[i];
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, 2 * Math.PI);
        ctx.fill();
      }
    },
    dispose: drawing.dispose,
  };
}

export function createRenderer(canvas, trace) {
  const context = canvas.getContext('webgl2', { antialias: true, alpha: false });
  return context ? wireRenderer(canvas, context, trace) : projectedRenderer(canvas, trace);
}

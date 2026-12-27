import {
  BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, InstancedBufferGeometry,
  InstancedInterleavedBuffer, InterleavedBufferAttribute,
  Matrix4, Mesh, Points, Scene, ShaderMaterial, Vector2, Vector4, WebGLRenderer,
} from 'three';
import { perimeterPoint } from './perimeter.js';
import { branchSignals, charcoal, displayColor, white } from './signals.js';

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

// Transport each original joint once per flow version. Every incident
// curve uses the same derivative, including where several children meet.
function mappedCurves({ nodes, limbs, roots }) {
  const positions = new Float64Array(3 * nodes.length);
  const incoming = new Float64Array(3 * nodes.length);
  const opposite = [0, 0, 0], plus = [0, 0, 0], minus = [0, 0, 0];
  const start = [0, 0, 0], end = [0, 0, 0], control1 = [0, 0, 0], control2 = [0, 0, 0];
  const cubic = { start, control1, control2, end }, straight = { start, end };
  let flow, offsets;

  function tangent(point, handle, i, neighbor) {
    if (offsets) {
      // Add the change in chord scaled by the joint's Fibonacci handle
      // ratio. At forks the incoming chord defines the common tangent.
      const other = nodes[neighbor].position;
      let length2 = 0, span2 = 0;
      for (let j = 0; j < 3; j++) {
        length2 += (handle[j] - point[j]) ** 2;
        span2 += (other[j] - point[j]) ** 2;
      }
      const ratio = span2 ? Math.sqrt(length2 / span2) : 0;
      for (let j = 0; j < 3; j++)
        plus[j] = handle[j] - point[j] + ratio * (offsets[3 * neighbor + j] - offsets[3 * i + j]);
      return;
    }
    // For a continuous spatial map use a centered difference.
    for (let j = 0; j < 3; j++) opposite[j] = 2 * point[j] - handle[j];
    flow.map(handle, plus);
    flow.map(opposite, minus);
    for (let j = 0; j < 3; j++) plus[j] = (plus[j] - minus[j]) / 2;
  }

  function refresh(next) {
    flow = next;
    offsets = next.offsets;
    for (let i = 0; i < nodes.length; i++) {
      const point = nodes[i].position;
      if (!offsets) flow.map(point, plus);
      for (let j = 0; j < 3; j++)
        positions[3 * i + j] = offsets ? point[j] + offsets[3 * i + j] : plus[j];
      if (i < roots || !limbs[i - roots].control2) continue;
      tangent(point, limbs[i - roots].control2, i, nodes[i].parent);
      for (let j = 0; j < 3; j++) incoming[3 * i + j] = plus[j];
    }
  }

  // Reuse the scratch vectors. The caller immediately packs each result.
  function read(i) {
    const child = roots + i, parent = nodes[child].parent;
    const limb = limbs[i];
    for (let j = 0; j < 3; j++) {
      start[j] = positions[3 * parent + j];
      end[j] = positions[3 * child + j];
    }
    if (!limb.control1 || !limb.control2) return straight;
    const joint = parent >= roots && limbs[parent - roots].control2;
    if (!joint) tangent(limb.start, limb.control1, parent, child);
    for (let j = 0; j < 3; j++) {
      control1[j] = start[j] + (joint ? -incoming[3 * parent + j] : plus[j]);
      control2[j] = end[j] + incoming[3 * child + j];
    }
    return cubic;
  }
  return { positions, refresh, read };
}

// Write the left part of a cubic split at t. Its two controls and tip
// are the left diagonal of de Casteljau's interpolation triangle.
function writeCurve({ start, control1, control2, end }, t, xyz, handles, offset) {
  if (t === 1 && control1 && control2) {
    for (let j = 0; j < 3; j++) {
      handles[offset + j] = control1[j];
      handles[offset + j + 3] = control2[j];
      xyz[offset + j + 3] = end[j];
    }
    return;
  }
  for (let j = 0; j < 3; j++) {
    const a = start[j], d = end[j], k = offset + j;
    if (!control1 || !control2) {
      // A straight segment has its controls at the two trisection points.
      const length = (d - a) * t;
      handles[k] = a + length / 3;
      handles[k + 3] = a + 2 * length / 3;
      xyz[k + 3] = t === 1 ? d : a + length;
      continue;
    }
    const b = control1[j], c = control2[j];
    const ab = a + (b - a) * t, bc = b + (c - b) * t, cd = c + (d - c) * t;
    const abc = ab + (bc - ab) * t, bcd = bc + (cd - bc) * t;
    handles[k] = ab;
    handles[k + 3] = abc;
    xyz[k + 3] = abc + (bcd - abc) * t;
  }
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
function branchQuads({ endpoints, controls }, colors) {
  const geometry = new InstancedBufferGeometry();
  const divisions = 5;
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
  const quads = branchQuads(wires, colors);
  for (let i = 0; i < trace.limbs.length; i++) {
    const fraction = maxWeight === minWeight ? 0.5
      : (signals[trace.roots + i].weight - minWeight) / (maxWeight - minWeight);
    const alpha = 0.13 + 0.74 * fraction;
    edgeColors.setW(2 * i, alpha);
    edgeColors.setW(2 * i + 1, alpha);
  }
  const pointColors = new BufferAttribute(new Float32Array(3 * indices.length), 3);
  edges.setAttribute('color', edgeColors);
  points.setAttribute('position', position);
  points.setAttribute('diameter', diameter);
  points.setAttribute('color', pointColors);
  // A sphere's volume is proportional to the cube of its diameter.
  const size = (i, growth = 1) => i < trace.roots ? 1.5
    : 1.5 * Math.cbrt(growth * signals[i].weight / trace.weightUnit);
  indices.forEach((i, j) => {
    position.array.set(trace.nodes[i].position, j * 3);
    diameter.setX(j, size(i));
  });

  function pointCount(edges) {
    let lo = trace.roots, hi = indices.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (indices[mid] < trace.roots + edges) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  let dark, last, mapped;
  const color = new Color();
  function update(cut, isDark, flow) {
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
    const changed = flow !== last?.flow || flow?.version !== last?.version;
    if (!changed && cut.time === last?.time) return;
    if (changed && flow) (mapped ??= mappedCurves(trace)).refresh(flow);
    wires.update(cut, flow ? mapped.read : undefined, changed);
    quads.instanceCount = cut.edges;
    const current = { begin: pointCount(cut.complete), end: pointCount(cut.edges),
      time: cut.time, flow, version: flow?.version };
    if (changed) {
      if (flow) position.array.set(mapped.positions.subarray(0, 3 * trace.roots));
      else for (let j = 0; j < trace.roots; j++) position.array.set(trace.nodes[j].position, 3 * j);
    }
    // Read terminal points directly from the final (possibly cut) curves.
    function attach(begin, end) {
      for (let j = begin; j < end; j++)
        position.copyAt(j, edges.attributes.position, 2 * (indices[j] - trace.roots) + 1);
    }
    if (changed) attach(trace.roots, indices.length);
    else {
      if (last) attach(last.begin, last.end);
      attach(current.begin, current.end);
    }
    if (last) for (let j = last.begin; j < last.end; j++) diameter.setX(j, size(indices[j]));
    for (let j = current.begin; j < current.end; j++) diameter.setX(j, size(indices[j], cut.growth));
    points.setDrawRange(0, current.end);
    markChanges(position, 3, last, current, changed);
    markChanges(diameter, 1, last, current);
    last = current;
  }
  return { edges, quads, points, update, dispose() { edges.dispose(); quads.dispose(); points.dispose(); } };
}

// Extrude half a CSS pixel to either side of the projected centerline.
// Normalized coordinates span two units across the viewport.
// Multiplication by clip.w cancels the perspective divide for this offset.
function branchMaterial() {
  return new ShaderMaterial({
    vertexColors: true, transparent: true, depthWrite: false,
    uniforms: { viewportCss: { value: new Vector2() } },
    vertexShader: `
      uniform vec2 viewportCss;
      attribute vec3 branchStart, control1, control2, branchEnd;
      attribute vec4 endColor;
      varying vec4 ink;
      void main() {
        float t = position.x;
        vec3 middle = mix(control1, control2, t);
        vec3 a = mix(mix(branchStart, control1, t), middle, t);
        vec3 b = mix(middle, mix(control2, branchEnd, t), t);
        vec3 tangent = b - a;
        if (dot(tangent, tangent) < 1e-16) tangent = branchEnd - branchStart;
        vec4 clip = projectionMatrix * modelViewMatrix * vec4(mix(a, b, t), 1.0);
        vec4 delta = projectionMatrix * modelViewMatrix * vec4(tangent, 0.0);
        // Differentiate the perspective divide. Its positive denominator
        // cancels when normalizing the perpendicular in screen space.
        vec2 axis = (delta.xy * clip.w - clip.xy * delta.w) * viewportCss;
        vec2 side = vec2(-axis.y, axis.x) / max(length(axis), 1e-7);
        clip.xy += position.y * side * clip.w / viewportCss;
        gl_Position = clip;
        ink = mix(color, endColor, t);
      }`,
    fragmentShader: `
      varying vec4 ink;
      void main() {
        gl_FragColor = ink;
        #include <colorspace_fragment>
      }`,
  });
}

// A prime bud shows its sphere's circular silhouette in screen units.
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

// Invert the camera projection on the plane through the origin normal
// to the viewing direction. The same anchors drive WebGL and Canvas 2D.
export function viewportRoots(camera, { width, height }, scale, out) {
  const axes = camera.matrixWorld.elements;
  const inset = Math.min(0.75 * unitSize(scale) + 0.5, Math.min(width, height) / 4);
  const count = out.length / 3;
  for (let i = 0; i < count; i++) {
    const [x, y] = perimeterPoint(i, count, width, height, inset);
    const right = (x - width / 2) / scale, up = (height / 2 - y) / scale;
    for (let j = 0; j < 3; j++) out[3 * i + j] = axes[j] * right + axes[4 + j] * up;
  }
  return out;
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
    draw(frame, camera, cut, scale, flow) {
      if (width !== frame.width || height !== frame.height || ratio !== frame.ratio) {
        ({ width, height, ratio } = frame);
        renderer.setPixelRatio(ratio);
        renderer.setSize(width, height, false);
        edges.material.uniforms.viewportCss.value.set(width, height);
      }
      renderer.setClearColor(frame.dark ? charcoal : white);
      buds.material.uniforms.unit.value = unitSize(scale) * ratio;
      drawing.update(cut, frame.dark, flow);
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

// Batch only edges with identical ink and opacity in Canvas 2D.
function paintGroups({ edges, points }) {
  const groups = new Map();
  const color = new Color();
  for (let i = 0; i < edges.attributes.color.count; i += 2) {
    const ink = color.fromBufferAttribute(edges.attributes.color, i).getStyle();
    const alpha = edges.attributes.color.getW(i);
    const key = ink + '/' + alpha;
    if (!groups.has(key)) groups.set(key, { ink, alpha, indices: [] });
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
  const { edges, points, quads } = drawing;
  const xyz = edges.attributes.position.array;
  const handles = quads.attributes.control1.data.array;
  const matrix = new Matrix4();
  const a = new Vector4(), b = new Vector4(), c = new Vector4(), d = new Vector4();
  let theme, paint;
  return {
    draw({ width, height, ratio, dark }, camera, cut, scale, flow) {
      const w = Math.round(width * ratio), h = Math.round(height * ratio);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.fillStyle = dark ? '#1e1e1e' : '#fff';
      ctx.fillRect(0, 0, width, height);
      drawing.update(cut, dark, flow);
      matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      function project(out, array, offset) {
        out.set(array[offset], array[offset + 1], array[offset + 2], 1).applyMatrix4(matrix);
        out.x = (1 + out.x / out.w) * width / 2;
        out.y = (1 - out.y / out.w) * height / 2;
      }
      if (theme !== dark) {
        theme = dark;
        paint = paintGroups(drawing);
      }
      ctx.lineWidth = 1;
      const pad = 0.5 + 1 / ratio;
      for (const { ink, alpha, indices } of paint.groups.values()) {
        if (indices[0] >= edges.drawRange.count) break;
        ctx.strokeStyle = ink;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        // The cubic stays inside its control hull. Preserve the original
        // paint batches and allow for stroke width and antialiasing.
        let count = 0, dirty = false;
        for (const i of indices) {
          if (i >= edges.drawRange.count) break;
          if (count++ % 128 === 0 && dirty) {
            ctx.stroke();
            ctx.beginPath();
            dirty = false;
          }
          const offset = i * 3;
          project(a, xyz, offset);
          project(b, handles, offset);
          project(c, handles, offset + 3);
          project(d, xyz, offset + 3);
          // Canvas takes an ordinary cubic. Scale its handles by the
          // clip-weight ratios to match both projected endpoint tangents.
          const bx = a.x + (b.x - a.x) * b.w / a.w, by = a.y + (b.y - a.y) * b.w / a.w;
          const cx = d.x + (c.x - d.x) * c.w / d.w, cy = d.y + (c.y - d.y) * c.w / d.w;
          if (Math.max(a.x, bx, cx, d.x) < -pad || Math.min(a.x, bx, cx, d.x) > width + pad ||
              Math.max(a.y, by, cy, d.y) < -pad || Math.min(a.y, by, cy, d.y) > height + pad) continue;
          ctx.moveTo(a.x, a.y);
          ctx.bezierCurveTo(bx, by, cx, cy, d.x, d.y);
          dirty = true;
        }
        if (dirty) ctx.stroke();
      }
      ctx.globalAlpha = 1;
      const unit = unitSize(scale);
      for (let i = 0; i < points.drawRange.count; i++) {
        project(a, points.attributes.position.array, i * 3);
        const { x, y } = a;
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

import {
  BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, LineBasicMaterial, LineSegments,
  Points, Scene, ShaderMaterial, Vector3, WebGLRenderer,
} from 'three';
import { branchSignals, charcoal, displayColor, white } from './signals.js';

// One pair of endpoints per actual growth step. The only vertices
// that change are those entering or leaving a partial generation.
export function wireGeometry(limbs) {
  const geometry = new BufferGeometry();
  const xyz = new Float32Array(6 * limbs.length);
  const position = new BufferAttribute(xyz, 3).setUsage(DynamicDrawUsage);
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
    const begin = Math.min(cut.complete, last?.complete ?? cut.complete);
    const end = Math.max(cut.edges, last?.edges ?? cut.edges);
    if (last) for (let i = last.complete; i < last.edges; i++)
      xyz.set(limbs[i].end, 6 * i + 3);
    for (let i = cut.complete; i < cut.edges; i++) {
      const limb = limbs[i];
      for (let j = 0; j < 3; j++)
        xyz[6 * i + 3 + j] = limb.start[j] + (limb.end[j] - limb.start[j]) * cut.growth;
    }
    if (end > begin) {
      position.clearUpdateRanges();
      position.addUpdateRange(begin * 6, (end - begin) * 6);
      position.needsUpdate = true;
    }
    geometry.setDrawRange(0, cut.edges * 2);
    last = cut;
  }
  return { geometry, update };
}

// The same buffers drive both projections. An edge carries its child's
// accumulated signal. Only roots and terminal nodes have point geometry.
export function drawingGeometry(trace) {
  const signals = branchSignals(trace);
  const wires = wireGeometry(trace.limbs);
  const edges = wires.geometry;
  const points = new BufferGeometry();
  const indices = [];
  // Only edges set the opacity range. Use the full trace so newly visible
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
  const pointColors = new BufferAttribute(new Float32Array(3 * indices.length), 3);
  edges.setAttribute('color', edgeColors);
  points.setAttribute('position', position);
  points.setAttribute('diameter', diameter);
  points.setAttribute('color', pointColors);
  indices.forEach((i, j) => position.array.set(trace.nodes[i].position, j * 3));

  let dark, time;
  const color = new Color();
  function update(cut, isDark) {
    if (dark !== isDark) {
      dark = isDark;
      for (let i = 0; i < trace.limbs.length; i++) {
        const signal = signals[trace.roots + i];
        displayColor(signal, dark, color, trace.colorRange);
        const fraction = maxWeight === minWeight ? 0.5
          : (signal.weight - minWeight) / (maxWeight - minWeight);
        const alpha = 0.13 + 0.74 * fraction;
        edgeColors.setXYZW(2 * i, color.r, color.g, color.b, alpha);
        edgeColors.setXYZW(2 * i + 1, color.r, color.g, color.b, alpha);
      }
      indices.forEach((i, j) =>
        displayColor(signals[i], dark, color, trace.colorRange).toArray(pointColors.array, 3 * j));
      edgeColors.needsUpdate = pointColors.needsUpdate = true;
    }
    if (cut.time === time) return;
    time = cut.time;
    wires.update(cut);
    let count = 0;
    for (const i of indices) {
      const edge = i - trace.roots;
      if (edge >= cut.edges) break;
      if (edge < 0) diameter.array[count] = 1.5;
      else {
        const offset = 6 * edge + 3;
        const xyz = edges.attributes.position.array;
        position.setXYZ(count, xyz[offset], xyz[offset + 1], xyz[offset + 2]);
        // Area, not diameter, is proportional to collision-weighted mass.
        diameter.array[count] = Math.sqrt(signals[i].weight / trace.weightUnit) * (edge < cut.complete ? 1 : cut.growth);
      }
      count++;
    }
    points.setDrawRange(0, count);
    position.needsUpdate = diameter.needsUpdate = true;
  }
  return { edges, points, update, dispose() { edges.dispose(); points.dispose(); } };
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
  const edges = new LineSegments(drawing.edges, new LineBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false,
  }));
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
      ctx.lineWidth = 1 / ratio;
      drawing.update(cut, dark);
      if (theme !== dark) {
        theme = dark;
        paint = paintGroups(drawing);
      }
      for (const { ink, alpha, indices } of paint.groups.values()) {
        if (indices[0] >= edges.drawRange.count) break;
        ctx.strokeStyle = ink;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        let count = 0;
        for (const i of indices) {
          if (i >= edges.drawRange.count) break;
          point.fromBufferAttribute(edges.attributes.position, i).project(camera);
          ctx.moveTo((1 + point.x) * width / 2, (1 - point.y) * height / 2);
          point.fromBufferAttribute(edges.attributes.position, i + 1).project(camera);
          ctx.lineTo((1 + point.x) * width / 2, (1 - point.y) * height / 2);
          if (++count % 128 === 0) { ctx.stroke(); ctx.beginPath(); }
        }
        if (count % 128) ctx.stroke();
      }
      ctx.globalAlpha = 1;
      const unit = unitSize(scale);
      for (let i = 0; i < points.drawRange.count; i++) {
        point.fromBufferAttribute(points.attributes.position, i).project(camera);
        ctx.fillStyle = paint.dots[i];
        ctx.beginPath();
        ctx.arc((1 + point.x) * width / 2, (1 - point.y) * height / 2,
          points.attributes.diameter.getX(i) * unit / 2, 0, 2 * Math.PI);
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

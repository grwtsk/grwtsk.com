import {
  BufferAttribute, BufferGeometry, DynamicDrawUsage, LineBasicMaterial, LineSegments,
  Points, PointsMaterial, Scene, Vector3, WebGLRenderer,
} from 'three';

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

// Roots follow the targets so they remain visible across all time cuts.
function pointPositions(trace) {
  return [...trace.targets, ...trace.nodes.slice(0, trace.roots)].map(point => point.position);
}

function wireRenderer(canvas, context, trace) {
  const renderer = new WebGLRenderer({ canvas, context, antialias: true });
  const scene = new Scene();
  const wires = wireGeometry(trace.limbs);
  const edges = new LineSegments(wires.geometry, new LineBasicMaterial());
  const points = new BufferGeometry();
  const positions = pointPositions(trace);
  points.setAttribute('position', new BufferAttribute(new Float32Array(positions.flat()), 3));
  const active = new Points(points, new PointsMaterial({ size: 2, sizeAttenuation: false }));
  scene.add(edges, active);
  let width, height, ratio;
  return {
    draw(frame, camera, cut) {
      if (width !== frame.width || height !== frame.height || ratio !== frame.ratio) {
        ({ width, height, ratio } = frame);
        renderer.setPixelRatio(ratio);
        renderer.setSize(width, height, false);
      }
      const ink = frame.dark ? 0xffffff : 0;
      renderer.setClearColor(frame.dark ? 0 : 0xffffff);
      edges.material.color.setHex(ink);
      active.material.color.setHex(ink);
      wires.update(cut);
      points.setDrawRange(cut.consumed, positions.length - cut.consumed);
      renderer.render(scene, camera);
    },
    dispose() {
      for (const obj of [edges, active]) {
        obj.geometry.dispose();
        obj.material.dispose();
      }
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}

// The fallback uses exactly the same vertices and camera as WebGL.
export function projectedRenderer(canvas, trace) {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('A canvas rendering context is required');
  const wires = wireGeometry(trace.limbs);
  const point = new Vector3();
  const positions = pointPositions(trace);
  return {
    draw({ width, height, ratio, dark }, camera, cut) {
      const w = Math.round(width * ratio), h = Math.round(height * ratio);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.fillStyle = dark ? '#000' : '#fff';
      ctx.fillRect(0, 0, width, height);
      ctx.strokeStyle = ctx.fillStyle = dark ? '#fff' : '#000';
      ctx.lineWidth = 1 / ratio;
      wires.update(cut);
      const vertices = wires.geometry.attributes.position;
      // Keep the rasterizer from having to resolve thousands of crossing
      // subpaths in a single stroke. Each batch ends on a complete edge.
      const batch = 128;
      for (let first = 0; first < cut.edges; first += batch) {
        const end = 2 * Math.min(first + batch, cut.edges);
        ctx.beginPath();
        for (let i = 2 * first; i < end; i++) {
          point.fromBufferAttribute(vertices, i).project(camera);
          const x = (1 + point.x) * width / 2, y = (1 - point.y) * height / 2;
          if (i % 2) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        }
        ctx.stroke();
      }
      for (let i = cut.consumed; i < positions.length; i++) {
        point.fromArray(positions[i]).project(camera);
        ctx.fillRect((1 + point.x) * width / 2 - 1, (1 - point.y) * height / 2 - 1, 2, 2);
      }
    },
    dispose() { wires.geometry.dispose(); },
  };
}

export function createRenderer(canvas, trace) {
  const context = canvas.getContext('webgl2', { antialias: true, alpha: false });
  return context ? wireRenderer(canvas, context, trace) : projectedRenderer(canvas, trace);
}

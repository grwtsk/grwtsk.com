import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera } from 'three';
import { bridgeLighting } from '../src/colonization/bridge-light.js';
import { createCadence } from '../src/colonization/cadence.js';
import { mediumClock } from '../src/colonization/drive.js';
import { fluidStep } from '../src/colonization/dynamics.js';
import { framePool } from '../src/colonization/frame-pool.js';
import { snapshot, pack, project, transfers, unpack } from '../src/colonization/frame-data.js';
import { createGravity } from '../src/colonization/gravity.js';
import { gpuFence } from '../src/colonization/pipeline.js';
import { drawingGeometry } from '../src/colonization/render.js';
import { createSpacetime } from '../src/colonization/spacetime.js';
import { visibleAt } from '../src/colonization/trace.js';

test('the pipeline admits one complete tick per available refresh without accumulating missed work', () => {
  for (const hz of [60, 120]) {
    const clock = createCadence();
    let frames = 0, previous = 0;
    for (let i = 0; i < hz * 3; i++) {
      const now = Math.round(i * 10000 / hz) / 10;
      const busy = i >= hz && i < hz + hz / 60;
      const draw = clock.accept(now, false, busy, true);
      if (busy) assert.equal(draw, false);
      if (!draw) continue;
      const step = mediumClock(clock, (now - previous) / 1000);
      assert.equal(step.delta, i ? fluidStep : 0);
      previous = now;
      frames++;
      clock.finish(12);
    }
    assert.equal(frames, 179);
  }
});

test('fractional refresh slots keep the same 60 tick target on faster panels', () => {
  for (const hz of [90, 144, 165]) {
    const clock = createCadence();
    let accepted = 0;
    for (let i = 0; i < 10 * hz; i++) {
      if (clock.accept(Math.round(10000 * i / hz) / 10, false, false, true)) {
        accepted++;
        clock.finish(5);
      }
    }
    assert.equal(accepted, 600);
  }
});

test('two GPU slots overlap rendering and simulation and poll only the oldest fence', () => {
  const deleted = [];
  let index = 0, busy = true;
  const fence = gpuFence({
    fenceSync: () => ++index, deleteSync: i => deleted.push(i),
    clientWaitSync(i, flags, timeout) {
      assert.deepEqual([i, flags, timeout], [1, 0, 0]);
      return Number(busy);
    },
    TIMEOUT_EXPIRED: 1,
  }, 2);
  fence.submit();
  assert.equal(fence.busy(), false);
  fence.submit();
  assert.equal(fence.busy(), true);
  busy = false;
  assert.equal(fence.busy(), false);
  fence.clear();
  assert.deepEqual(deleted, [1, 2]);
});

test('out-of-order replies remain bounded and an interruption discards stale results', () => {
  const workers = [];
  class Worker {
    constructor() { workers.push(this); }
    postMessage(data) { this.data = data; }
    reply() { this.onmessage({ data: this.data }); }
    terminate() { this.stopped = true; }
  }
  const pool = framePool(Worker, 2, null);
  workers.forEach(w => w.reply());
  assert.ok(pool.ready);
  const send = id => pool.submit({ id }, (buffers = { xyz: new Float32Array(6) }) => ({ buffers }));
  send(1);
  send(2);
  workers[1].reply();
  assert.ok(pool.busy());
  assert.equal(pool.take(), undefined);
  workers[0].reply();
  const first = pool.take();
  assert.equal(first.id, 1);
  send(3);
  assert.equal(workers[0].data.buffers, first.packet.buffers);
  pool.clear();
  workers[0].reply();
  assert.equal(pool.take(), undefined);
  assert.ok(pool.ready);
  send(4);
  workers[1].reply();
  assert.equal(pool.take().id, 4);
  workers[0].onerror();
  assert.ok(workers.every(w => w.stopped));
  assert.ok(!pool.ready && !pool.busy());
});

test('batched mass clouds feed identical instantaneous and delayed fields through a periodic seam', () => {
  const a = createGravity(), b = createGravity();
  const rows = [[0.3, 0.7, 1], [0.2, 0.9, 1], [0.9, 1]];
  const batch = createSpacetime(a, rows), direct = createSpacetime(b, rows);
  const xyz = Float64Array.of(-0.2, 1.25, -1.25, 0.124, -0.3, 0, 70.2, 0.1, -8.92);
  const masses = Float64Array.of(1, 0.3, 1.7);
  for (const count of [2, 3, 0, 1, 3]) {
    batch.begin();
    direct.begin();
    xyz[0] += 0.21;
    batch.cloud(xyz, masses, count);
    for (let i = 0; i < count; i++) direct.deposit(...xyz.subarray(3 * i, 3 * i + 3), masses[i]);
    assert.equal(a.mass, b.mass);
    assert.deepEqual(a.density, b.density);
    batch.advance(fluidStep);
    direct.advance(fluidStep);
    assert.deepEqual(batch.potential, direct.potential);
  }
  assert.throws(() => batch.cloud(xyz, masses, 4), RangeError);
});

test('transferred partial tips, bridge spans and decaying light match direct rendering', t => {
  const nodes = [-0.5, 0.5, -0.3, 0.3].map((x, i) => ({
    parent: i < 2 ? -1 : i - 2, position: [x, i < 2 ? 0 : 0.3, 0],
  }));
  const limbs = nodes.slice(2).map(({ parent, position: end }) => ({
    start: nodes[parent].position, end, birth: 1, control1: [0, 0, 0], control2: [0.2, 0.2, 0],
  }));
  const trace = { nodes, limbs, weightUnit: 1, roots: 2, targets: [], duration: 1,
    votes: [[], [], [{ color: [1, 0, 0] }], [{ color: [0, 0, 1] }]],
    bridges: [{ a: 2, b: 3, weight: 1, birth: 1 }] };
  const metric = createSpacetime(createGravity());
  const camera = new PerspectiveCamera();
  camera.position.z = 2;
  camera.updateMatrixWorld();
  const direct = drawingGeometry(trace), main = drawingGeometry(trace), output = drawingGeometry(trace);
  const workers = [drawingGeometry(trace), drawingGeometry(trace)];
  for (const model of [direct, main, output, ...workers]) t.after(model.dispose);
  const frame = { width: 800, height: 600, follow: () => 300 };
  const flow = { offsets: new Float64Array(12), version: 0, opticalField: () => metric };
  const active = new Map([[3, 1]]);
  let buffers;
  for (const [i, time] of [0.4, 1, 1, 1, 1, 1].entries()) {
    const cut = visibleAt(trace, time);
    frame.dark = i >= 4;
    flow.version++;
    flow.offsets[6] += 0.01;
    if (i === 1) active.set(2, 1);
    if (i === 2) active.delete(3);
    direct.prepare(frame, camera, cut, 300, flow);
    direct.update(cut, frame.dark, flow, active, null, false, 0.07);
    const settings = main.prepare(frame, camera, cut, 300, flow, true);
    main.update(cut, frame.dark, flow, active, null, false, 0.07, true);
    assert.deepEqual(main.projection.visible(), direct.projection.visible());
    const source = snapshot(main, frame, camera, cut, flow, settings, buffers);
    const packet = structuredClone(source, { transfer: transfers(source) });
    assert.equal(flow.offsets.length, 12);
    const worker = workers[i % 2];
    project(worker, camera, metric, packet);
    worker.update(cut, frame.dark, { offsets: packet.buffers.offsets }, null, null, false, 0, false, packet.fronts);
    pack(worker, packet);
    unpack(output, packet, { update() {} });
    buffers = packet.buffers;
    for (const [key, attribute] of Object.entries(direct.points.attributes))
      assert.deepEqual(output.points.attributes[key].array, attribute.array, key);
    for (const [a, b] of [[output.quads, direct.quads], [output.links.quads, direct.links.quads],
      [output.links.spans, direct.links.spans]]) {
      assert.equal(a.instanceCount, b.instanceCount);
      if (!a.instanceCount) continue;
      for (const key of ['branchStart', 'control1', 'color', 'ambientStart']) {
        const used = mesh => mesh.attributes[key].data.array.subarray(0, mesh.instanceCount * mesh.attributes[key].data.stride);
        assert.deepEqual(used(a), used(b), key);
      }
    }
  }
});

test('worker RGB packing matches the shader texture after the emitting region contracts', t => {
  const gl = { getExtension: () => true, getParameter: () => 128 };
  const direct = bridgeLighting(gl), output = bridgeLighting(gl);
  t.after(direct.dispose);
  t.after(output.dispose);
  const packet = { buffers: {} };
  const drawing = { points: { attributes: {}, setDrawRange() {}, drawRange: { count: 0, start: 0 } }, quads: { instanceCount: 0 } };
  for (const key of ['position', 'diameter', 'color', 'priority', 'emission', 'radiance', 'ambient']) {
    drawing.points.attributes[key] = { array: new Float32Array(0) };
    packet.buffers[key] = new Float32Array(0);
  }
  for (const n of [18, 9, 17, 31, 7]) {
    const size = 3 * n ** 3;
    const field = { nx: n, ny: n, nz: n, ox: -1, oy: -2, oz: -3, size, scale: 2,
      grid: Float64Array.from({ length: size }, (_, i) => Math.sin(i)), reference: 3.18, interior: Infinity };
    direct.update(field);
    pack(drawing, packet, field);
    unpack(drawing, packet, output);
    assert.deepEqual(output.uniforms.lightGrid.value.image.data, direct.uniforms.lightGrid.value.image.data);
  }
});

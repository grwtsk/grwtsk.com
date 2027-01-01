import assert from 'node:assert/strict';
import test from 'node:test';
import { profileInputs } from '../src/colonization/bridge-profiles.js';
import { diffuseField } from '../src/colonization/diffuse-field.js';
import { pack, transfers, unpack } from '../src/colonization/frame-data.js';
import { drawingGeometry } from '../src/colonization/render.js';

function scene() {
  const nodes = [-0.5, 0.5, -0.3, 0.3].map((x, i) => ({
    parent: i < 2 ? -1 : i - 2, position: [x, i < 2 ? 0 : 0.3, 0],
  }));
  const limbs = nodes.slice(2).map(({ parent, position: end }) => ({
    start: nodes[parent].position, end, birth: 1,
  }));
  return { nodes, limbs, weightUnit: 1, roots: 2, targets: [], duration: 1,
    votes: [[], [], [{ color: [1, 0, 0] }], [{ color: [0, 0, 1] }]],
    bridges: Array.from({ length: 64 }, () => ({ a: 2, b: 3, weight: 1, birth: 1 })) };
}

function curves(drawing, selected, interior) {
  const { quads, spans, resize } = drawing.links;
  quads.instanceCount = 64;
  resize(72);
  for (const mesh of [quads, spans]) {
    const xyz = mesh.attributes.branchStart.data.array, handles = mesh.attributes.control1.data.array;
    for (let i = 0; i < mesh.instanceCount; i++) {
      const x = selected.includes(i) && i !== 5 ? 2.4 : 0;
      xyz.set([x, i * 0.001, 0, x + 0.02, 0.03, 0.01], 6 * i);
      // Exercise the strict control-hull test at a negative boundary.
      const bend = i === 5 && selected.includes(i) ? -interior : x + 0.01;
      handles.set([bend, 0.2, 0, x, 0.1, 0], 6 * i);
    }
  }
}

test('only completely transparent bridges can omit their exterior profile during GPU shading', t => {
  const drawing = drawingGeometry(scene());
  t.after(drawing.dispose);
  curves(drawing, [1, 5, 13], 2);
  const { quads } = drawing.links;
  const color = quads.attributes.color.data.array;
  color[8 + 3] = color[8 * 13 + 7] = 0.4;
  assert.equal(profileInputs(quads, 2, true).count, 2);
  assert.equal(quads.attributes.profileIndex.getX(13), 1);
  assert.equal(profileInputs(quads, 2, false).count, 3);
  assert.equal(quads.attributes.profileIndex.getX(13), 2);
});

test('compact exterior texels match full bridge profiles through resizing and worker transfer', t => {
  const trace = scene();
  const full = drawingGeometry(trace), worker = drawingGeometry(trace, undefined, { update: () => true });
  const output = drawingGeometry(trace);
  for (const drawing of [full, worker, output]) t.after(drawing.dispose);
  const light = diffuseField([{ radius: 0.1, power: 1, origin: [0, 0, 0] }]);
  const sources = [-8, 0, 2.4, 2.41].map(x => ({ position: { x, y: 0, z: 0 } }));
  light.begin(sources, sources.length);
  for (const { position } of sources) light.add(position.x, 0, 0, 1, 0.5, 0.2);
  light.diffuse();
  const lattice = light.lattice;
  const ambient = sampleRGB => ({ intensity: 1, userData: { sampleRGB } });
  let buffers = {};
  for (const key of ['color', 'priority']) buffers[key] = worker.points.attributes[key].array.slice();
  for (const selected of [[5, 21, 50], [], [1, 2, 3, 4, 5, 12, 20, 22, 29], [7]]) {
    for (const drawing of [full, worker]) curves(drawing, selected, lattice.interior);
    full.illuminate(() => {}, ambient((...args) => light.sampleRGB(...args)), light);
    worker.illuminate(() => {}, ambient(light.sampleRGB), light);
    const packet = pack(worker, { buffers }, lattice);
    assert.deepEqual(packet.profiles, [0, selected.length, selected.length]);
    const received = structuredClone(packet, { transfer: transfers(packet) });
    unpack(output, received, { update() {} });
    buffers = received.buffers;
    for (const name of ['quads', 'spans']) {
      const reference = full.links[name].attributes.ambientStart.data;
      for (const { links } of [worker, output]) {
        const { attributes, userData } = links[name];
        const { data, width, height } = userData.profile.image;
        assert.equal(data.length, 4 * width * height);
        assert.ok(data.length < reference.array.length);
        for (const [row, i] of selected.entries()) {
          assert.equal(attributes.profileIndex.getX(i), row);
          assert.deepEqual(data.slice(row * 68, row * 68 + 68), reference.array.slice(i * 68, i * 68 + 68));
        }
      }
    }
  }
});

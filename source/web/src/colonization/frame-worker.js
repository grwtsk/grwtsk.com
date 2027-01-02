import { PerspectiveCamera } from 'three';
import { drawingGeometry } from './render.js';
import { whitePoint } from './transfer.js';
import { pointLights } from './point-lights.js';
import { gpuLighting } from './gpu-lighting.js';
import { metricView } from './spacetime.js';
import { pack, project, transfers } from './frame-data.js';

// Workers own no clock. All time-dependent quantities come from one
// committed solver step, even when a different worker shaded its predecessor.
const camera = new PerspectiveCamera();
let drawing, emitters, metric, lattice, compute;
self.onmessage = async ({ data }) => {
  if (data.trace) {
    const grid = {
      gpuWires: true,
      update(field) {
        if (!field) return false;
        const { nx, ny, nz, size } = field;
        if (!size || Math.max(nx, ny, nz) > data.limit) return false;
        lattice = field;
        return true;
      },
    };
    drawing = drawingGeometry(data.trace, data.focusPrime, grid);
    emitters = pointLights({ worker: true });
    try { compute = await gpuLighting(); }
    catch (error) { console.warn('WebGPU lighting unavailable', error); }
    self.postMessage(null);
    return;
  }
  const { width, height, dark, buffers, cut, fronts } = data;
  metric ??= metricView({ ...data.metric });
  metric.potential = buffers.potential;
  camera.projectionMatrix.fromArray(data.projection);
  camera.matrixWorldInverse.fromArray(data.inverse);
  project(drawing, camera, metric, data);
  drawing.update(cut, dark, { offsets: buffers.offsets }, null, null, false, 0, false, fronts);
  lattice = undefined;
  const { attributes } = drawing.points;
  attributes.color.array.set(buffers.color);
  if (compute) {
    try {
      const light = emitters.update(drawing, dark, width, height, camera, metric, true);
      lattice = await compute(drawing, light, data);
    } catch (error) {
      console.warn('WebGPU lighting failed, resuming in Wasm', error);
      compute = undefined;
    }
  }
  data.gpuLight = !!lattice;
  if (!lattice) {
    emitters.update(drawing, dark, width, height, camera, metric);
    data.peak = whitePoint(attributes, drawing.projection.visible());
  }
  self.postMessage(pack(drawing, data, lattice), transfers(data));
};

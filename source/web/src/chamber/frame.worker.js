import { unpackWindow } from './score/ordinate-memory.js';
import { createFrame, spectrum } from './primitive.js';

let aperture;
self.onmessage = ({ data: { id, memory, points, p, next, duration } }) => {
  try {
    if (memory) aperture = spectrum(unpackWindow(memory));
    const scan = createFrame(aperture, points, p, next, duration);
    let step;
    do step = scan.next(); while (!step.done);
    const frame = step.value;
    const buffers = new Set();
    for (const a of [frame.pcm, ...Object.values(frame.field)]) {
      if (ArrayBuffer.isView(a)) buffers.add(a.buffer);
    }
    self.postMessage({ id, frame }, [...buffers]);
  } catch (error) {
    self.postMessage({ id, error: error.message });
  }
};

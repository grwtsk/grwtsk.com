import { unpackWindow } from './score/ordinate-memory.js';
import { createFrame, spectrum } from './primitive.js';

let aperture;
self.onmessage = ({ data: { id, memory, p, next, duration } }) => {
  try {
    if (memory) aperture = spectrum(unpackWindow(memory));
    const scan = createFrame(aperture, p, next, duration);
    let step;
    do step = scan.next(); while (!step.done);
    const frame = step.value;
    self.postMessage({ id, frame }, frame.pcm ? [frame.pcm.buffer] : []);
  } catch (error) {
    self.postMessage({ id, error: error.message });
  }
};

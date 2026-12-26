import { unpackWindow } from './score/ordinate-memory.js';
import { createFrame, spectrum } from './primitive.js';

let aperture;
self.onmessage = ({ data: { id, memory, p, next, duration, selected } }) => {
  try {
    if (memory) aperture = spectrum(unpackWindow(memory));
    const scan = createFrame(aperture, p, next, duration, selected);
    let step;
    do step = scan.next(); while (!step.done);
    const frame = step.value;
    const { bins, power, real, imag } = frame.trace;
    const buffers = [bins.buffer, power.buffer, real.buffer, imag.buffer];
    if (frame.pcm) buffers.push(frame.pcm.buffer);
    self.postMessage({ id, frame }, buffers);
  } catch (error) {
    self.postMessage({ id, error: error.message });
  }
};

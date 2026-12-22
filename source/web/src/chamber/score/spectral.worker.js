import { predict } from './predictor.js';

let z;
let job;
const port = new MessageChannel();
port.port1.onmessage = advance;

function advance() {
  if (!job) return;
  const { id, scan } = job;
  try {
    const until = performance.now() + 10;
    do {
      const { value, done } = scan.next();
      if (done) {
        job = null;
        self.postMessage({ id, result: value }, value ? [value.scores.buffer, value.memory.buffer] : []);
        return;
      }
    } while (performance.now() < until);
    port.port2.postMessage(null);
  } catch (error) {
    job = null;
    self.postMessage({ id, error: error.message });
  }
}

self.onmessage = ({ data }) => {
  if (data.z) {
    z = data.z;
    return;
  }
  const active = !!job;
  job = { id: data.id, scan: predict(z, data.x, data.ticks) };
  if (!active) advance();
};

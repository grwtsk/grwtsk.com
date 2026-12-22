import { createAffine } from '../../domain/affine.js';

// Only scheduling and transfer happen here. Each Rust step consumes at
// most 8192 ordinates. A new request supersedes the current scan.
let engine;
let request;
const port = new MessageChannel();
port.port1.onmessage = advance;

function advance() {
  if (!request) return;
  for (let block = 0; block < 32; block++) {
    if (!engine.step()) continue;
    const { x } = request;
    const result = engine.result();
    self.postMessage({ x, score: engine.score(), ...result }, [result.energy.buffer, result.packed.buffer]);
    request = null;
    return;
  }
  port.port2.postMessage(null);
}

self.onmessage = ({ data }) => {
  if (data.init) {
    engine = createAffine(data.module);
    engine.initializeScan(data.notes, data.H, data.z);
    return;
  }
  const active = !!request;
  request = data;
  engine.start(data.x, data.count, data.high);
  if (!active) advance();
};

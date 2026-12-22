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
    if (request.crossing === null) {
      request.crossing = engine.advanceProbe();
      continue;
    }
    if (!request.crossing) {
      self.postMessage({ x: request.x, crossing: 0 });
      request = null;
      return;
    }
    if (!request.scanning) {
      engine.start(request.crossing, request.count, request.high);
      request.scanning = true;
    }
    if (!engine.step()) continue;
    const { x, count, high } = request;
    const score = engine.score();
    const apertureScore = engine.apertureScore();
    // The two detector sums measure the predicted crossing. The sounding
    // vertex uses the same unique weighted knots as the stage at x.
    const result = engine.preview(x, count, high);
    self.postMessage({ x, crossing: request.crossing, score, apertureScore, ...result }, [
      result.energy.buffer,
      result.packed.buffer,
    ]);
    request = null;
    return;
  }
  port.port2.postMessage(null);
}

self.onmessage = ({ data }) => {
  if (data.init) {
    engine = createAffine(data.module, { userCount: 0 });
    engine.initializeScan(data.notes, data.H, data.z);
    return;
  }
  const active = !!request;
  request = data;
  request.crossing = engine.probe(data.x, data.limit, data.high);
  if (!active) advance();
};

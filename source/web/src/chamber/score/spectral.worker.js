// Worker accumulates in bounded batches. A generation change cancels a
// stale request at a block boundary. One resident vector, no basis matrix.
let z,
  lut,
  notes,
  H,
  token = 0;
self.onmessage = ({ data: d }) => {
  if (d.init) {
    z = d.z;
    lut = d.lut;
    notes = d.notes;
    H = d.H;
    return;
  }
  const tag = ++token,
    u = Math.log(d.x),
    energy = new Float64Array(notes.length);
  let i = 0,
    sum = 0,
    peak = -1,
    lead = 0,
    bin = 0;
  const ends = notes.map(
    (v, j) => z[0] * (z[z.length - 1] / z[0]) ** (((v + (notes[j + 1] ?? 100)) * 0.5) / 48),
  );
  function weight(t) {
    const j = t | 0;
    return lut[j] + (lut[j + 1] - lut[j]) * (t - j);
  }
  function step() {
    if (tag !== token) {
      port.port1.close();
      port.port2.close();
      return;
    }
    const end = Math.min(z.length, i + 262144);
    while (i < end) {
      const stop = Math.min(end, i + 8192);
      for (; i < stop; i++) {
        const g = z[i],
          c = Math.cos(g * u);
        sum -= weight(g * (65536 / H)) * c;
        if (i < d.count) {
          while (g > ends[bin]) bin++;
          const w = weight(g * (65536 / d.high)),
            power = w * w * (0.55 - 0.45 * c);
          energy[bin] += power;
          if (power > peak) {
            peak = power;
            lead = bin;
          }
        }
      }
    }
    if (i < z.length) {
      port.port2.postMessage(1);
      return;
    }
    postMessage({ x: d.x, energy, lead, score: (sum * 2 * Math.PI * Math.sqrt(d.x)) / (H * d.area * u) });
    port.port1.close();
    port.port2.close();
  }
  const port = new MessageChannel();
  port.port1.onmessage = step;
  step();
};

export function createPartials(chamber) {
  const session = {};
  const queueTones = new Map();
  session.spectralWorker = null;
  let waiting = 0;
  function openSpectralWorker() {
    if (session.spectralWorker || typeof Worker === 'undefined') return;
    try {
      session.spectralWorker = new Worker(new URL('./spectral.worker.js', import.meta.url), {
        type: 'module',
      });
      const profile = chamber.windowProfile.init();
      profile.high = 1;
      const lut = Float64Array.from(
        {
          length: 65538,
        },
        (_, i) => chamber.windowProfile.widthAt(i / 65536, profile),
      );
      const z = chamber.ordinates.slice();
      session.spectralWorker.postMessage(
        {
          init: true,
          z,
          lut,
          notes: chamber.synth.notes,
          H: chamber.windowProfile.H,
        },
        [z.buffer, lut.buffer],
      );
      session.spectralWorker.onmessage = ({ data: r }) => {
        // A disagreement must never alter the frozen score or queue the
        // same scan forever. Keep the sampled fallback for that note.
        if (r.score > 2 / 3 === chamber.score.passes(r.x)) {
          queueTones.set(r.x, finishChord(r.energy, r.lead));
        } else {
          queueTones.set(r.x, levelsAt(r.x, chamber.score.minimum(r.x)));
        }
        if (queueTones.size > 48) queueTones.delete(queueTones.keys().next().value);
        waiting = 0;
        if (chamber.time.running) prefetch();
      };
    } catch {
      session.spectralWorker?.terminate();
      session.spectralWorker = null;
    }
  }
  function prefetch() {
    if (waiting || !session.spectralWorker || !chamber.time.leg) return;
    let x = chamber.time.leg.y;
    for (let k = 0; k < 14 && x <= chamber.score.finishAt; k++) {
      const res = chamber.score.minimum(x);
      if (!queueTones.has(x)) {
        waiting = x;
        session.spectralWorker.postMessage({
          x,
          count: res.count,
          high: res.required,
          area: 0.15 * (1.19 * 1.555 + 0.845 * 1.935),
        });
        break;
      }
      x = res.target;
    }
  }
  function levelsAt(x, res) {
    if (queueTones.has(x)) return queueTones.get(x);
    if (chamber.time.toneCache.has(x)) return chamber.time.toneCache.get(x);
    const energy = new Float64Array(chamber.synth.notes.length),
      u = Math.log(x);
    let strongest = -1,
      lead = 0,
      bin = 0;
    const size = Math.min(4096, res.count);
    for (let i = 0; i < size; i++) {
      const g = chamber.ordinates[Math.floor(((i + 0.5) * res.count) / size)],
        w = chamber.windowProfile.widthAt(g, {
          ...chamber.windowProfile.init(),
          high: res.required,
        });
      const power = w * w * (0.55 - 0.45 * Math.cos(g * u)),
        note =
          (48 * Math.log(g / chamber.ordinates[0])) /
          Math.log(chamber.ordinates.at(-1) / chamber.ordinates[0]);
      while (bin < 20 && note > (chamber.synth.notes[bin] + chamber.synth.notes[bin + 1]) * 0.5) bin++;
      energy[bin] += power;
      if (power > strongest) {
        strongest = power;
        lead = bin;
      }
    }
    const result = finishChord(energy, lead);
    chamber.time.toneCache.set(x, result);
    if (chamber.time.toneCache.size > 48)
      chamber.time.toneCache.delete(chamber.time.toneCache.keys().next().value);
    return result;
  }
  function finishChord(energy, lead) {
    // The three strongest bands carry the chord, with the rest underneath.
    const ranks = chamber.synth.notes.map((_, i) => i).sort((i, j) => energy[j] - energy[i]);
    const chord = new Float64Array(chamber.synth.notes.length);
    let sum = 0;
    for (let k = 0; k < ranks.length; k++) {
      const j = ranks[k];
      chord[j] = Math.sqrt(energy[j]) * 2 ** (-chamber.synth.notes[j] / 32) * (k < 3 ? 1 : 0.18);
      sum += chord[j] ** 2;
    }
    for (let i = 0; i < chord.length; i++) chord[i] /= Math.sqrt(sum) || 1;
    return {
      lead,
      chord,
    };
  }
  return Object.assign(session, {
    levelsAt,
    prefetch,
    openSpectralWorker,
  });
}

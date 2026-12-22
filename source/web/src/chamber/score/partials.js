export function createPartials(chamber) {
  const session = {};
  const queueTones = new Map();
  session.spectralWorker = null;
  let waiting = 0;
  const engine = chamber.affine;
  engine.initializeScan(chamber.synth.notes, chamber.windowProfile.H);
  // The LUT allocation can grow WebAssembly memory. Rebind once before drawing.
  chamber.ordinates = engine.ordinates();
  // A preview and a completed scan use the same packed wire format. Only
  // the sounding leg (or the inspected cell) may replace the live frame.
  let selected = null;
  function present() {
    const profile = chamber.windowProfile;
    if (profile.elliptic || !profile.prefixCount) {
      engine.idle();
      selected = null;
      return;
    }
    const x = chamber.resolutionStudy.cursorCell();
    const frame =
      chamber.time.leg?.A ??
      (chamber.score.automatic
        ? levelsAt(x, chamber.ink.guide)
        : engine.preview(x, profile.prefixCount, profile.shape.high));
    if (frame !== selected) {
      engine.select(frame);
      selected = frame;
    }
  }
  function openSpectralWorker() {
    if (session.spectralWorker || typeof Worker === 'undefined') return;
    try {
      session.spectralWorker = new Worker(new URL('./spectral.worker.js', import.meta.url), {
        type: 'module',
      });
      const z = chamber.ordinates.slice();
      session.spectralWorker.postMessage(
        {
          init: true,
          z,
          module: engine.module,
          notes: chamber.synth.notes,
          H: chamber.windowProfile.H,
        },
        [z.buffer],
      );
      session.spectralWorker.onmessage = ({ data: r }) => {
        // A disagreement must never alter the frozen score or queue the
        // same scan forever. Keep the sampled fallback for that note.
        const detected = r.score > 2 / 3;
        if (detected === chamber.score.passes(r.x)) {
          queueTones.set(r.x, finishChord(r));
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
        });
        break;
      }
      x = res.target;
    }
  }
  function levelsAt(x, res) {
    if (queueTones.has(x)) return queueTones.get(x);
    if (chamber.time.toneCache.has(x)) return chamber.time.toneCache.get(x);
    const result = finishChord(engine.preview(x, res.count, res.required));
    chamber.time.toneCache.set(x, result);
    if (chamber.time.toneCache.size > 48)
      chamber.time.toneCache.delete(chamber.time.toneCache.keys().next().value);
    return result;
  }
  function finishChord({ energy, lead, count, packed }) {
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
      count,
      packed,
    };
  }
  return Object.assign(session, {
    present,
    levelsAt,
    prefetch,
    openSpectralWorker,
  });
}

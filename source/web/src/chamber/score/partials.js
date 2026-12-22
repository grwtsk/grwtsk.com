export function createPartials(chamber) {
  const engine = chamber.affine;
  engine.initializeScan(chamber.synth.notes, chamber.windowProfile.H);
  // Even between score points, the live rank and the rendered window
  // must describe the same weighted ordinates. Prefetch never selects it.
  let selected;
  function present() {
    const frame = chamber.windowProfile.frame;
    if (frame === selected) return;
    if (frame) engine.select(frame);
    else engine.idle();
    selected = frame;
  }
  function levelsAt(x, res) {
    return finishChord(engine.preview(x, res.count, res.required, res.bits));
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
  return { present, levelsAt };
}

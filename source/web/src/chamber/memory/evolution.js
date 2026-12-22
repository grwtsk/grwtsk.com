export function createEvolution(chamber) {
  // A bounded population. Challengers stay outside the live planner until
  // two continuous passes have been scored against the same incoming notes.

  const generations = Array(16).fill(0);
  let trial = null,
    revision = 1,
    serial = 0,
    accepted = 0,
    step = -1,
    seed = 184271;
  function rand() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  function breed() {
    if (trial) return;
    const { book, memory } = chamber.journeys;
    // Prefer whole successful phrases. Early on, reuse contiguous two-
    // or three-note passages that performed well even if their endings failed.
    const parents = [];
    memory.forEach(([n, score, detail, late, ...values], id) => {
      if (!n || detail < 0.68) return;
      if (score > 0 && late >= 0)
        parents.push({
          id,
          start: 0,
          len: 6,
          rank: 1 + score,
        });
      else {
        let best = null;
        for (let len = 2; len <= 3; len++)
          for (let j = 0; j <= 6 - len; j++) {
            const v = values.slice(j, j + len),
              rank = v.reduce((a, b) => a + b, 0) / len;
            if (Math.min(...v) >= -0.012 && rank > 0.035 && (!best || rank > best.rank))
              best = {
                id,
                start: j,
                len,
                rank,
              };
          }
        if (best) parents.push(best);
      }
    });
    if (parents.length < 2) return;
    parents.sort((a, b) => b.rank - a.rank);
    const draw = () => parents.splice(Math.floor(rand() ** 2 * Math.min(4, parents.length)), 1)[0];
    const a = draw(),
      b = draw(),
      cut = 2 + Math.floor(3 * rand());
    const origin = (p, t) => book[p.id][p.start + (t % p.len)];
    const pivot = Math.floor(rand() * 6),
      layer = Math.floor(rand() * 4);
    const amount = (rand() < 0.5 ? -1 : 1) * (0.065 + 0.095 * rand());
    const track = Array.from(
      {
        length: 6,
      },
      (_, j) =>
        Array.from(
          {
            length: 4,
          },
          (_, i) => {
            const left = origin(a, j)[i],
              right = origin(b, (j - cut + 6) % 6)[i];
            const w = chamber.windowProfile.clamp(0.5 + (j - cut + 0.5) * 0.65, 0, 1);
            const d = Math.min(Math.abs(j - pivot), 6 - Math.abs(j - pivot));
            const mutation = amount * Math.exp(-0.65 * d * d) * [1, -0.25, 0.35, -0.25][(i - layer + 4) % 4];
            return chamber.windowProfile.clamp(chamber.time.blend(left, right, w) + mutation, -0.72, 0.72);
          },
        ),
    );
    // Smooth the seam as well as internal changes before a repeated trial.
    const smooth = track.map((row, j) =>
      row.map((v, i) => 0.76 * v + 0.12 * (track[(j + 1) % 6][i] + track[(j + 5) % 6][i])),
    );
    const source = serial % 2 === 0 ? chamber.recurring.seed() : null;
    if (source)
      for (let j = 0; j < 6; j++)
        for (let i = 0; i < 4; i++) smooth[j][i] = chamber.time.blend(smooth[j][i], source.track[j][i], 0.72);
    const phrase = source
      ? source.phrase.map((v) => ({
          ...v,
        }))
      : chamber.duets.progeny([a.id, b.id], smooth, rand);
    if (!phrase) return;
    const reference = book[a.id];
    trial = {
      interference: source?.last,
      phrase,
      reference,
      id: ++serial,
      track: smooth,
      parents: [a.id, b.id],
      cut,
      pivot,
      layer,
      gen: 1 + Math.max(generations[a.id], generations[b.id]),
    };
    step = -1;
    revision++;
  }
  function receive(msg) {
    if (
      !trial ||
      trial.id !== msg.id ||
      !chamber.time.running ||
      !chamber.acoustics.roomOn ||
      !chamber.skin.enabled
    )
      return;
    if (!msg.done) {
      step = msg.step;
      return;
    }
    const child = trial;
    trial = null;
    step = -1;
    revision++;
    const a = chamber.journeys.assess(msg.done.slice(0, 6)),
      b = chamber.journeys.assess(msg.done.slice(6));
    if (a && b) {
      const avg = a.map((x, i) => (x + b[i]) / 2);
      const musical = chamber.duets.strength(child.phrase, msg.done);
      const fitness = 0.82 * avg[0] - 0.14 * Math.abs(a[0] - b[0]) + 0.18 * musical;
      const eligible = chamber.journeys.memory
        .map((r, i) => ({
          i,
          score: r[1],
        }))
        .filter(
          ({ i }) =>
            !child.parents.includes(i) &&
            chamber.journeys.memory[i][0] &&
            chamber.journeys.live?.id !== i &&
            chamber.journeys.chosen !== i,
        );
      const worst = eligible.sort((x, y) => x.score - y.score)[0];
      if (
        worst &&
        musical > 0.32 &&
        avg[0] > -0.025 &&
        fitness > Math.max(0.008, worst.score + 0.01) &&
        Math.min(a[0], b[0]) > -0.08 &&
        Math.min(a[1], b[1]) >= 0.68 &&
        Math.min(a[2], b[2]) >= -0.055 &&
        Math.min(...a.slice(3), ...b.slice(3)) > -0.55
      ) {
        const i = worst.i;
        chamber.journeys.book[i] = child.track;
        chamber.journeys.memory[i] = [2, fitness, ...avg.slice(1)];
        generations[i] = child.gen;
        accepted++;
        chamber.duets.welcome(child, i, fitness);
      }
    }
    breed();
  }
  function save() {
    return {
      book: chamber.journeys.book,
      generations,
      serial,
      accepted,
      seed,
      trial,
    };
  }
  function restore(x) {
    const uint = (v) => Number.isSafeInteger(v) && v >= 0 && v <= 4294967295;
    const vector = (t) =>
      Array.isArray(t) &&
      t.length === 6 &&
      t.every(
        (v) =>
          Array.isArray(v) && v.length === 4 && v.every((q) => Number.isFinite(q) && Math.abs(q) <= 0.721),
      );
    if (
      !x ||
      !Array.isArray(x.book) ||
      x.book.length !== 16 ||
      !x.book.every(vector) ||
      !Array.isArray(x.generations) ||
      x.generations.length !== 16 ||
      !x.generations.every(uint) ||
      ![x.serial, x.accepted, x.seed].every(uint)
    )
      return;
    x.book.forEach((r, i) => {
      chamber.journeys.book[i] = r;
      generations[i] = x.generations[i];
    });
    serial = x.serial;
    accepted = x.accepted;
    seed = x.seed;
    const t = x.trial;
    if (
      t &&
      chamber.duets.valid(t.phrase) &&
      vector(t.reference) &&
      t.id === serial &&
      vector(t.track) &&
      uint(t.gen) &&
      Array.isArray(t.parents) &&
      t.parents.length === 2 &&
      t.parents.every((i) => uint(i) && i < 16) &&
      uint(t.cut) &&
      t.cut <= 4 &&
      uint(t.pivot) &&
      t.pivot < 6 &&
      uint(t.layer) &&
      t.layer < 4
    )
      trial = t;
    revision++;
    breed();
  }
  return {
    breed,
    receive,
    save,
    restore,
    generations,
    get revision() {
      return revision;
    },
    get trial() {
      return trial;
    },
    get step() {
      return step;
    },
  };
}

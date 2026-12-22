// Four delays share a single sample clock, including during visual stalls.
// The dry signal and the first reflections never pass through this controller.
class RoomNetwork extends AudioWorkletProcessor {
  constructor() {
    super();
    this.lines = Array.from({ length: 4 }, (_, i) => ({
      data: new Float32Array(16384),
      delay: sampleRate * [0.015, 0.027, 0.041, 0.046][i],
      target: sampleRate * [0.015, 0.027, 0.041, 0.046][i],
      low: 0,
      cut: 0.4,
      cutGoal: 0.4,
      level: 0,
      base: 0.63,
      goal: 0.63,
      reg: 1,
      energy: 0,
      applied: 0,
    }));
    this.copies = Array.from({ length: 2 }, () => ({
      lines: this.lines.map((l) => ({ ...l, data: new Float32Array(16384) })),
    }));
    this.buffer = new Float32Array(128);
    this.frequencies = Array.from(
      { length: 21 },
      (_, i) => 110 * 2 ** (Math.floor(i / 5) + [0, 2, 4, 7, 9][i % 5] / 12),
    );
    this.control = this.lines.map((l) => ({ ...l, data: new Float32Array(16384) }));
    this.nursery = this.lines.map((l) => ({ ...l, data: new Float32Array(16384) }));
    this.progress = [];
    this.child = null;
    this.waiting = null;
    this.finished = -1;
    this.shadow = this.lines.map((l) => ({ ...l, data: new Float32Array(16384) }));
    this.phrase = [];
    this.segment = null;
    this.route = -1;
    this.priorEnd = -1;
    this.calendar = [];
    this.joint = false;
    this.round = -1;
    this.serial = 0;
    this.age = 0;
    this.actual = 0;
    this.index = 0;
    this.enabled = false;
    this.pos = 0;
    this.drive = 0;
    this.clock = 0;
    this.mix = new Float64Array(4);
    this.weights = [0.7, -0.57, 0.64, 0.52];
    this.port.onmessage = ({ data }) => {
      if (this.route < 0) {
        this.route = data[0][8] ?? 0;
        this.book = data[0][9];
      }
      if (data[0][9]) {
        this.book = data[0][9];
        this.waiting = data[0][11];
      }
      this.calendar = data[0][10] || [];
      if (this.segment && this.calendar.length && this.calendar[0][0] > this.segment.end + 0.035) {
        this.segment = null;
        this.phrase = [];
        this.progress = [];
      }
      if (this.round < 0) this.round = data[0][7] || 0;
      this.enabled = !!data[0][6];
      if (!this.enabled) {
        this.phrase = [];
        this.progress = [];
        this.segment = null;
        this.age = 0;
        this.actual = 0;
      }
      this.hz = data[0][5];
      data.forEach(([d, hz, g, neutral, move], i) => {
        if (![d, hz, g].every(Number.isFinite)) return;
        const l = this.lines[i];
        l.neutral = neutral * sampleRate;
        l.move = move;
        l.target = Math.max(16, Math.min(16380, d * sampleRate));
        l.goal = Math.min(0.86, Math.max(0.01, g));
        l.cutGoal = 1 - Math.exp((-2 * Math.PI * hz) / sampleRate);
      });
    };
  }
  // Alternate isolated changes with a complete four-path audition.
  begin() {
    this.joint = !this.joint;
    if (this.joint) {
      this.slot = (this.round * 13 + 5) % 32;
      const scale = this.slot < 16 ? 0.3 : 0.62;
      this.vector = [0, 1, 2, 3].map((i) => (this.slot & (1 << i) ? scale : -scale));
    }
    const i = this.serial % 4;
    this.index = i;
    const q = [0.48, -0.48, -0.78, 0.78][(Math.floor(this.serial / 4) + i) % 4];
    this.action = q;
    if (!this.joint) this.serial++;
    this.basePhase = (this.lines[i].neutral / sampleRate) * this.hz;
    this.phases = this.lines.map((l) => (l.neutral / sampleRate) * this.hz);
    for (const l of this.lines) l.total = 0;
    this.pitch = this.hz;
    this.age = 0;
    this.signal = 0;
    this.motion = 0;
    for (const branch of this.copies) {
      branch.cost = 0;
      branch.env = [];
      branch.samples = 0;
      branch.power = 0;
      for (let j = 0; j < 4; j++) {
        const l = this.lines[j],
          copy = branch.lines[j];
        copy.total = 0;
        copy.data.set(l.data);
        copy.delay = l.delay;
        copy.low = l.low;
        copy.energy = 0;
        copy.level = l.level;
        copy.base = l.base;
        copy.reg = l.reg;
        copy.applied = l.applied;
        copy.cut = l.cut;
      }
    }
  }
  // Keep a continuous silent delay network across six real audio-clock
  // boundaries. Do not restart its buffers at the intervening notes.
  boundary() {
    const t = currentTime;
    if (this.segment && t >= this.segment.end) {
      const s = this.segment;
      if (s.samples >= 0.07 * sampleRate && s.reference.length >= 3) {
        const scale = (0.36 * sampleRate) / s.samples;
        this.phrase.push({
          before: s.before.map((v) => v * scale),
          after: s.after.map((v) => v * scale),
          reference: s.reference,
          variant: s.variant,
        });
        if (this.child) {
          this.progress.push({
            before: s.baseline.map((v) => v * scale),
            after: s.test.map((v) => v * scale),
            reference: s.comparison,
            variant: s.echo,
          });
          if (this.progress.length === 12) {
            this.finished = this.child.id;
            this.port.postMessage({ offspring: { id: this.finished, done: this.progress } });
            this.progress = [];
            this.child = null;
          }
        }
        if (this.phrase.length === 6) {
          this.port.postMessage({ journey: { id: this.route, done: this.phrase } });
          this.route = (this.route + 1) % 16;
          this.phrase = [];
        }
      } else {
        this.phrase = [];
        this.progress = [];
      }
      this.priorEnd = s.end;
      this.segment = null;
    }
    if (this.segment) return;
    const event = this.calendar.find((pair) => pair[0] <= t && pair[1] > t);
    if (!event || t - event[0] > 0.04) return;
    if (Math.abs(this.priorEnd - event[0]) > 0.035) {
      this.phrase = [];
      this.progress = [];
    }
    if (!this.child && this.waiting && this.waiting.id !== this.finished) this.child = this.waiting;
    if (this.child) {
      if (!this.progress.length) {
        for (let i = 0; i < 4; i++) {
          const l = this.lines[i];
          for (const r of [this.nursery[i], this.control[i]]) {
            r.data.set(l.data);
            for (const k of ['delay', 'low', 'level', 'cut', 'applied', 'base', 'reg']) r[k] = l[k];
            r.energy = 0;
            r.total = 0;
            r.drive = this.drive;
          }
        }
      }
      this.port.postMessage({ offspring: { id: this.child.id, step: this.progress.length } });
    }
    if (!this.phrase.length) {
      for (let i = 0; i < 4; i++) {
        const l = this.lines[i],
          r = this.shadow[i];
        r.data.set(l.data);
        for (const k of ['delay', 'low', 'level', 'cut', 'applied', 'base', 'reg']) r[k] = l[k];
        r.energy = 0;
        r.total = 0;
      }
    }
    this.segment = {
      tick: event[2] || 0.18,
      comparison: [],
      baseline: [0, 0, 0, 0],
      controlEnergy: 0,
      echo: [],
      test: [0, 0, 0, 0],
      mark: 0,
      energy: 0,
      begin: event[0],
      end: event[1],
      samples: 0,
      count: 0,
      ref: 0,
      alt: 0,
      before: [0, 0, 0, 0],
      after: [0, 0, 0, 0],
      reference: [],
      variant: [],
    };
    this.port.postMessage({ journey: { id: this.route, step: this.phrase.length, begin: event[0] } });
  }
  audition(input, size, start) {
    const s = this.segment,
      offset = this.book[this.route][this.phrase.length];
    s.ref += this.blockEnergy;
    for (let j = 0; j < 4; j++) {
      const a = this.lines[j],
        b = this.shadow[j];
      b.target = a.neutral + ((sampleRate * 0.32) / 343) * offset[j];
      b.goal = a.goal;
      b.cutGoal = a.cutGoal;
      s.before[j] += (a.strain * size) / sampleRate;
    }
    this.run(this.shadow, input, null, size, start);
    for (let j = 0; j < 4; j++) s.after[j] += (this.shadow[j].strain * size) / sampleRate;
    s.alt += this.blockEnergy;
    s.count += size;
    s.samples += size;
    if (s.count >= sampleRate * 0.018) {
      s.reference.push(s.ref / (4 * s.count));
      s.variant.push(s.alt / (4 * s.count));
      s.ref = s.alt = s.count = 0;
    }
  }
  // A third silent comparison carries its own state across the seam
  // between two six-gap passes. Only the live branch writes to outputs.
  // Both offline returns receive the same pitched lead, delayed answer,
  // accent envelope and live backing. Neither has an output connection.
  duetSignal(input, size, s) {
    const note = this.child.phrase[this.progress.length % 4],
      len = Math.max(0.01, s.end - s.begin);
    const gate = Math.max(0.025, len - note.gate * s.tick);
    const start = (0.5 + 0.28 * (note.beat - 1)) * s.tick;
    const f = this.frequencies[note.pitch],
      g = this.frequencies[note.answer];
    if (this.buffer.length < size) this.buffer = new Float32Array(size);
    for (let j = 0; j < size; j++) {
      const t = (s.samples - size + j) / sampleRate,
        u = t / gate,
        v = (t - start) / s.tick;
      const lead =
        u >= 0 && u < 1
          ? Math.min(1, t / 0.026) * (0.28 + 0.72 * Math.exp(-5 * u)) * Math.min(1, 5 * (1 - u))
          : 0;
      const answer =
        v >= 0 && v < 1 ? Math.min(1, 9 * v) * Math.exp(-1.35 * v) * Math.min(1, 5 * (1 - v)) : 0;
      // Phase continuity under the same two-semitone curve as the live voices.
      const x = s.leadPhase || 0,
        y = s.answerPhase || 0;
      const a = -t / len,
        b = (start + 0.14 * s.tick - t) / len;
      s.leadPhase = x + ((2 * Math.PI * f) / sampleRate) * 2 ** (a / (6 * (2 + Math.abs(a))));
      if (t >= start)
        s.answerPhase = y + ((2 * Math.PI * g) / sampleRate) * 2 ** (b / (6 * (2 + Math.abs(b))));
      this.buffer[j] =
        0.68 * (input ? input[j] : 0) +
        0.28 * note.accent * lead * (Math.sin(x) + 0.18 * Math.sin(2 * x)) +
        0.13 * answer * Math.sin(y);
    }
    return this.buffer;
  }
  offspring(input, size, start) {
    const s = this.segment,
      offset = this.child.track[this.progress.length % 6];
    for (let i = 0; i < 4; i++) {
      const l = this.lines[i],
        r = this.nursery[i];
      r.target = l.neutral + ((sampleRate * 0.32) / 343) * offset[i];
      r.goal = l.goal;
      r.cutGoal = l.cutGoal;
    }
    const signal = this.duetSignal(input, size, s);
    for (let i = 0; i < 4; i++) {
      const l = this.lines[i],
        r = this.control[i];
      r.target = l.neutral + ((sampleRate * 0.32) / 343) * this.child.reference[this.progress.length % 6][i];
      r.goal = l.goal;
      r.cutGoal = l.cutGoal;
    }
    this.run(this.control, signal, null, size, start);
    for (let i = 0; i < 4; i++) s.baseline[i] += (this.control[i].strain * size) / sampleRate;
    s.controlEnergy += this.blockEnergy;
    if (s.count === 0) {
      s.comparison.push(s.controlEnergy / (4 * (s.samples - s.mark)));
      s.controlEnergy = 0;
    }
    this.run(this.nursery, signal, null, size, start);
    for (let i = 0; i < 4; i++) s.test[i] += (this.nursery[i].strain * size) / sampleRate;
    s.energy += this.blockEnergy;
    if (s.count === 0) {
      s.echo.push(s.energy / (4 * (s.samples - s.mark)));
      s.mark = s.samples;
      s.energy = 0;
    }
  }
  process(inputs, outputs) {
    if (this.enabled && this.book) this.boundary();
    const size = outputs[0][0].length,
      input = inputs[0][0];
    if (this.enabled && this.age === 0) this.begin();
    const start = this.pos;
    const actual = this.run(this.lines, input, outputs, size, start);
    if (this.enabled && this.segment) {
      this.audition(input, size, start);
      if (this.child) this.offspring(input, size, start);
    }
    if (this.enabled) {
      const i = this.index;
      for (let k = 0; k < 2; k++) {
        const b = this.copies[k];
        for (let j = 0; j < 4; j++) {
          const s = this.lines[j],
            l = b.lines[j];
          if (this.joint) {
            // Reference follows the live trajectory. The alternate return
            // uses coordinated radial travel on all four folded paths.
            l.target = k ? s.neutral + ((sampleRate * 0.32) / 343) * this.vector[j] : s.target;
          } else
            l.target = i === j ? s.neutral + ((sampleRate * 0.32) / 343) * (k ? this.action : 0) : s.target;
          l.goal = s.goal;
          l.cutGoal = s.cutGoal;
        }
        const cost = this.run(b.lines, input, null, size, start);
        if (this.joint) {
          b.samples += size;
          b.power += this.blockEnergy;
          if (b.samples >= sampleRate * 0.018) {
            b.env.push(b.power / (4 * b.samples));
            b.samples = 0;
            b.power = 0;
          }
        }
        if (this.age > 0.085 * sampleRate) b.cost += (cost * size) / sampleRate;
      }
      this.signal += (this.drive * size) / sampleRate;
      if (this.age > 0.085 * sampleRate) {
        this.motion += (this.lines[i].move * size) / sampleRate;
        this.actual += (actual * size) / sampleRate;
      }
      this.age += size;
      if (this.age >= 0.36 * sampleRate) {
        if (this.signal > 0.00006) {
          if (this.joint) {
            const [ref, variant] = this.copies;
            this.port.postMessage({
              rehearsal: {
                index: this.round,
                id: this.slot,
                before: ref.lines.map((l) => l.total),
                after: variant.lines.map((l) => l.total),
                reference: ref.env,
                variant: variant.env,
              },
            });
            this.round = (this.round + 1) % 32;
          } else
            this.port.postMessage({
              test: [
                i,
                this.basePhase,
                this.pitch,
                this.action,
                this.copies[0].cost,
                this.copies[1].cost,
                this.motion / 0.275,
                this.actual,
                this.phases,
                this.copies[0].lines.map((l) => l.total),
                this.copies[1].lines.map((l) => l.total),
                this.lines.map((l) => l.total),
              ],
            });
        }
        this.age = 0;
        this.actual = 0;
      }
    }
    this.pos = (start + size) & 16383;
    return true;
  }
  run(lines, input, outputs, size, pos) {
    const dt = size / sampleRate,
      mix = this.mix;
    const trace = 1 - Math.exp(-dt / 0.096),
      smooth = 1 - Math.exp(-dt / 0.09);
    let power = 0;
    for (let j = 0; j < size; j++) {
      const x = input ? input[j] : 0;
      power += x * x;
      for (let i = 0; i < 4; i++) {
        const l = lines[i],
          data = l.data;
        // Bound the read-head velocity, even on large chamber changes.
        l.delay += Math.min(0.012, Math.max(-0.012, (l.target - l.delay) / (0.21 * sampleRate)));
        const p = pos - l.delay,
          k = Math.floor(p),
          f = p - k;
        const v = (1 - f) * data[k & 16383] + f * data[(k + 1) & 16383];
        l.low += l.cut * (v - l.low);
        l.energy += l.low * l.low;
        if (outputs) outputs[i][0][j] = l.low;
        l.applied += (l.base * l.reg - l.applied) * ((0.00045 * 48000) / sampleRate);
        mix[i] = l.low * l.applied;
      }
      // Normalized Hadamard scattering preserves energy before damping.
      const a = mix[0] + mix[1],
        b = mix[0] - mix[1],
        c = mix[2] + mix[3],
        d = mix[2] - mix[3];
      mix[0] = (a + c) * 0.5;
      mix[1] = (b + d) * 0.5;
      mix[2] = (a - c) * 0.5;
      mix[3] = (b - d) * 0.5;
      for (let i = 0; i < 4; i++) {
        const v = mix[i],
          u = Math.abs(v);
        const feedback = u <= 0.53 ? v : Math.sign(v) * (0.53 + 0.27 * Math.tanh((u - 0.53) / 0.27));
        lines[i].data[pos] = feedback + x * this.weights[i];
      }
      pos = (pos + 1) & 16383;
    }
    // Compare sustained stored energy with incoming excitation. A strong
    // new note raises the allowance immediately. Release damping slowly.
    const current = power / size;
    if (outputs)
      this.drive += (current - this.drive) * (current > this.drive ? 1 - Math.exp(-dt / 0.012) : trace);
    let drive = this.drive;
    if (lines === this.control || lines === this.nursery) {
      const l = lines[0];
      drive = l.drive ?? this.drive;
      drive += (current - drive) * (current > drive ? 1 - Math.exp(-dt / 0.012) : trace);
      l.drive = drive;
    }
    this.blockEnergy = 0;
    let mean = 0;
    for (const l of lines) {
      this.blockEnergy += l.energy;
      l.level += trace * (l.energy / size - l.level);
      l.energy = 0;
      mean += 0.25 * l.level;
    }
    let score = 0;
    for (const l of lines) {
      const excess = (0.68 * l.level + 0.32 * mean) / (0.0036 + 1.45 * drive);
      const burden = Math.max(0, excess - 0.56);
      l.strain = burden + 0.75 * (1 - l.reg);
      if (this.enabled && this.age > 0.085 * sampleRate) l.total += (burden + 0.75 * (1 - l.reg)) * dt;
      score += (0.15 + (l === lines[this.index] ? 0.4 : 0)) * (burden + 0.75 * (1 - l.reg));
      const target = 1 / Math.sqrt(1 + 1.25 * Math.max(0, excess - 0.72));
      l.reg += (target - l.reg) * (1 - Math.exp(-dt / (target < l.reg ? 0.024 : 0.53)));
      l.cut += smooth * (l.cutGoal - l.cut);
      l.base += smooth * (l.goal - l.base);
    }
    if (outputs) this.clock += size;
    if (this.clock > sampleRate / 20) {
      this.clock = 0;
      this.port.postMessage(
        lines.map((l) => [
          Math.sqrt(l.level),
          l.reg,
          l.applied,
          l.delay / sampleRate,
          (0.68 * l.level + 0.32 * mean) / (0.0036 + 1.45 * this.drive),
        ]),
      );
    }
    return score;
  }
}
registerProcessor('four-returns', RoomNetwork);

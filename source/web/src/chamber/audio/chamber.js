export function createAcoustics(chamber) {
  const session = {};
  function returnNetwork(feed, wet, gain, filter) {
    const pans = [-0.86, 0.72, -0.42, 0.96].map((pan) => {
      const p = chamber.synth.audio.createStereoPanner();
      p.pan.value = pan;
      p.connect(wet);
      return p;
    });
    const state = {
      meter: pans.map(() => [0, 1, 0]),
      update() {},
      settings: null,
    };
    function native() {
      // Restricted browsers can use a quieter, fully connected native graph.
      // Limit the absolute sum of every row, even if the UI stops updating.
      const lines = pans.map((p, i) => {
        const d = chamber.synth.audio.createDelay(0.12),
          b = filter('lowpass', 3800, -7),
          g = gain(0.5);
        d.delayTime.value = 0.015 + 0.009 * i;
        feed.connect(gain([0.7, -0.57, 0.64, 0.52][i])).connect(d);
        d.connect(b).connect(g);
        b.connect(gain(0.44)).connect(p);
        const a = chamber.synth.audio.createAnalyser();
        a.fftSize = 2048;
        b.connect(a);
        return {
          d,
          b,
          g,
          a,
          lim: knee(0.42, 0.76),
          reg: 1,
        };
      });
      lines.forEach(({ g, lim }, i) => {
        g.connect(lim);
        lines.forEach(({ d }, j) =>
          lim.connect(gain(i === j ? 0.52 : (i & j) === 1 ? -0.16 : 0.16)).connect(d),
        );
      });
      const data = new Float32Array(2048);
      state.update = (settings) =>
        lines.forEach(({ d, b, g, a }, i) => {
          const [time, hz, base] = settings[i],
            now = chamber.synth.audio.currentTime;
          a.getFloatTimeDomainData(data);
          let s = 0;
          for (const v of data) s += v * v;
          const level = Math.sqrt(s / data.length),
            reg = 1 / Math.sqrt(1 + 28 * Math.max(0, s / data.length - 0.0225));
          const value = Math.min(0.83, base) * reg;
          d.delayTime.setTargetAtTime(time, now, 0.27);
          b.frequency.setTargetAtTime(hz, now, 0.085);
          g.gain.setTargetAtTime(value, now, value < g.gain.value ? 0.025 : 0.48);
          state.meter[i] = [level, reg, value];
        });
      if (state.settings) state.update(state.settings);
    }
    async function start() {
      if (!chamber.synth.audio.audioWorklet) return native();
      try {
        await chamber.synth.audio.audioWorklet.addModule(
          new URL('./four-returns.worklet.js', import.meta.url),
        );
        if (chamber.lifetime.aborted) return;
        const node = new AudioWorkletNode(chamber.synth.audio, 'four-returns', {
          channelCount: 1,
          channelCountMode: 'explicit',
          numberOfOutputs: 4,
          outputChannelCount: [1, 1, 1, 1],
        });
        node.port.onmessage = (e) => {
          if (e.data.offspring) chamber.evolution.receive(e.data.offspring);
          else if (e.data.journey) chamber.journeys.accept(e.data.journey);
          else if (e.data.rehearsal) chamber.rehearsal.record(e.data.rehearsal);
          else if (e.data.test) {
            chamber.outcomes.record(e.data.test);
            chamber.council.observe(e.data.test);
          } else state.meter = e.data;
        };
        node.onprocessorerror = () => {
          node.disconnect();
          feed.disconnect(node);
          native();
        };
        pans.forEach((p, i) => node.connect(gain(0.44), i).connect(p));
        feed.connect(node);
        state.update = (settings) => {
          node.port.postMessage(settings);
          if (settings[0][9]) state.sentBook = chamber.evolution.revision;
        };
        if (state.settings) state.update(state.settings);
      } catch {
        native();
      }
    }
    start();
    return state;
  }
  // Geometric acoustics approximation. Coordinates are in metres.
  // Shell cross-sections are integrated on the displaced triangle mesh. The lattice is
  // treated as a set of folded acoustic paths rather than solid partitions.
  session.room = null;
  session.roomOn = true;
  const cSound = 343;
  function chamberModel(rows, axis, points, links, source, ear) {
    const { area, volume, arc, diam, shell } = chamber.skin.measure(rows, axis),
      top = rows.at(-1);
    let length = 0,
      longest = 0,
      turns = 0,
      travel = 0;
    let orbitAnchor = axis,
      edgeAnchor = axis;
    for (let j = 1; j < points.length; j++) {
      const p = points[j - 1],
        q = points[j],
        d = chamber.frameBody.length(p, q, 0);
      length += d;
      if (d > longest) {
        longest = d;
        orbitAnchor = q;
      }
      if (j > 1) {
        const v = p
            .clone()
            .sub(points[j - 2])
            .normalize(),
          w = q.clone().sub(p).normalize();
        turns += 0.5 * (1 - v.dot(w));
      }
    }
    const degree = new Map();
    let far = 0;
    for (const [a, b, id] of links) {
      const d = chamber.frameBody.length(a, b, 1);
      travel += d;
      if (d > far) {
        far = d;
        edgeAnchor = b;
      }
      degree.set(id, 1 + (degree.get(id) || 0));
    }
    const orbitMean = length / Math.max(1, points.length - 1);
    const edgeMean = travel / Math.max(1, links.length);
    const scattering = turns / Math.max(1, points.length - 2);
    const density = links.length / Math.max(1, degree.size);
    const branch = density / (density + 8);
    const h = Math.max(0.01, top.y - rows[0].y);
    const free = (4 * volume) / Math.max(1e-7, area);
    // Reflective virtual shell. Open paths contribute extra losses.
    const loss =
      (0.008 + 0.006 * (1 - scattering) + 0.009 * (1 - branch)) *
      (1 - 0.075 * chamber.archive.depth.reduce((a, b) => a + b, 0));
    const decay = chamber.windowProfile.clamp(
      (0.161 * volume) / (Math.max(0.000001, area) * loss),
      0.18,
      2.5,
    );
    const anchors = [shell, orbitAnchor, edgeAnchor];
    const rim = chamber.frameBody.perimeter;
    const paths = [2 * arc * rim, length, 2 * edgeMean * (1 + density * 0.45) * rim];
    const arrivals = anchors.map(
      (a, i) =>
        (Math.max(0, source.distanceTo(a) + a.distanceTo(ear) - source.distanceTo(ear)) + paths[i]) / cSound,
    );
    const modes = [
      cSound / (2 * h),
      cSound / (2 * diam),
      cSound / (2 * arc * rim + 0.001),
      cSound / Math.max(0.03, 2 * orbitMean + free),
      cSound / Math.max(0.03, 2 * edgeMean + free),
    ].map((f, i) =>
      chamber.windowProfile.clamp(f * (1 - 0.11 * chamber.archive.depth[[0, 0, 3, 1, 2][i]]), 75, 6500),
    );
    const diffusion = [
      12 * free + arc,
      16 * free + orbitMean * 3,
      18 * free + edgeMean * 4,
      22 * free + diam * rim + branch * 4,
    ];
    const baseDelays = diffusion.map((d, i) =>
      chamber.windowProfile.clamp((d + 1.6 * i + 2) / cSound, 0.007, 0.083),
    );
    // Four folded round trips through the changing radial clearance.
    const delays = baseDelays.map((t, i) =>
      chamber.windowProfile.clamp(
        t +
          (8 * chamber.foresight.offset(i, (chamber.ink.pi / 2 - (i * chamber.ink.pi) / 2) / (i + 2))) /
            cSound,
        0.007,
        0.083,
      ),
    );
    return {
      baseDelays,
      volume,
      area,
      free,
      decay,
      scattering,
      branch,
      anchors,
      arrivals,
      modes,
      delays,
      strength: [1, length > 0 ? 0.55 + 0.45 * scattering : 0, links.length ? 0.55 + 0.45 * branch : 0],
    };
  }
  function buildChamber() {
    const gain = (v) => {
      const g = chamber.synth.audio.createGain();
      g.gain.value = v;
      return g;
    };
    const filter = (type, hz, q) => {
      const b = chamber.synth.audio.createBiquadFilter();
      b.type = type;
      b.frequency.value = hz;
      b.Q.value = q;
      return b;
    };
    const input = gain(1),
      wet = gain(session.roomOn ? 0.63 : 0);
    input.channelCount = 1;
    input.channelCountMode = 'explicit';
    wet.connect(chamber.synth.output);
    const send = filter('highpass', 60, -3);
    input.connect(send);
    const feed = gain(0.34);
    send.connect(feed);
    const taps = Array.from(
      {
        length: 3,
      },
      () => {
        const d = chamber.synth.audio.createDelay(0.5),
          p = chamber.synth.audio.createPanner(),
          g = gain(0);
        p.panningModel = 'equalpower';
        p.refDistance = 1;
        p.rolloffFactor = 0.35;
        send.connect(d).connect(g).connect(p).connect(wet);
        g.connect(feed);
        return {
          d,
          p,
          g,
        };
      },
    );
    const modes = Array.from(
      {
        length: 5,
      },
      (_, i) => {
        const b = filter('bandpass', 300, 9),
          g = gain(0);
        send
          .connect(b)
          .connect(g)
          .connect(taps[i % 3].p);
        g.connect(feed);
        return {
          b,
          g,
        };
      },
    );
    const network = returnNetwork(feed, wet, gain, filter);
    session.room = {
      input,
      wet,
      taps,
      modes,
      network,
      model: null,
    };
  }
  function updateChamber(rows, axis, points, links) {
    if (!session.room || !chamber.synth.playing || !chamber.spatial.space.eye) return;
    const source = chamber.ink.loc(chamber.crests.cursor, 0.795, 0.44 + 0.055 * chamber.time.motion.pulse);
    const m = chamberModel(rows, axis, points, links, source, chamber.spatial.space.eye);
    const now = chamber.synth.audio.currentTime,
      initial = !session.room.model;
    const aim = (p, value, slew = 0.052) => {
      if (initial) p.setValueAtTime(value, now);
      else p.setTargetAtTime(value, now, slew);
    };
    session.room.taps.forEach(({ d, p, g }, i) => {
      aim(d.delayTime, chamber.windowProfile.clamp(m.arrivals[i], 0.001, 0.45), 0.12);
      aim(g.gain, [0.34, 0.32, 0.29][i] * m.strength[i]);
      chamber.spatial.vectorParams(p, 'position', m.anchors[i], now, initial ? 'place' : 'follow');
    });
    session.room.modes.forEach(({ b, g }, i) => {
      aim(b.frequency, m.modes[i], 0.055);
      aim(
        b.Q,
        chamber.windowProfile.clamp(
          5 + 5 * chamber.archive.depth[[0, 0, 3, 1, 2][i]] + 10 * m.decay + 3 * m.branch,
          5,
          28,
        ),
      );
      aim(g.gain, i < 3 ? 0.49 : 0.4 * m.strength[i - 2]);
    });
    const network = session.room.network;
    network.settings = m.delays.map((t, i) => [
      t,
      chamber.windowProfile.clamp(6400 - 2600 * m.scattering - 1500 * m.branch - 270 * i, 1700, 6500),
      Math.pow(0.001, t / m.decay),
      m.baseDelays[i],
      chamber.foresight.paths[i].shape,
      chamber.foresight.paths[i].hz || 220,
      chamber.time.running && session.roomOn && chamber.skin.enabled,
      chamber.rehearsal.cursor,
    ]);
    network.settings[0].push(
      chamber.journeys.cursor,
      network.sentBook === chamber.evolution.revision ? null : chamber.journeys.book,
      chamber.time.queue.map((L) => [L.begin, L.end, L.duration / L.ticks]),
      network.sentBook === chamber.evolution.revision ? null : chamber.evolution.trial,
    );
    network.update(network.settings);
    session.room.model = m;
  }
  function chamberSwitch() {
    session.roomOn = !session.roomOn;
    if (session.room)
      session.room.wet.gain.setTargetAtTime(
        session.roomOn ? 0.63 : 0,
        chamber.synth.audio.currentTime,
        0.018,
      );
  }

  // Transparent below onset, smooth finite ceiling above it. Web Audio
  // clamps the curve index outside [-1,1]. No render-thread callbacks.
  function knee(onset, ceiling) {
    const shaper = chamber.synth.audio.createWaveShaper(),
      n = 8192;
    shaper.curve = Float32Array.from(
      {
        length: 2 * n + 1,
      },
      (_, i) => {
        const x = (i - n) / n,
          a = Math.abs(x),
          w = ceiling - onset;
        return a <= onset ? x : Math.sign(x) * (onset + w * Math.tanh((a - onset) / w));
      },
    );
    return shaper;
  }
  return Object.assign(session, {
    cSound,
    buildChamber,
    knee,
    updateChamber,
    chamberSwitch,
  });
}

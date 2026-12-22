export function createCounterpoint(chamber) {
  let buses = null,
    noiseBuffer;
  function mixParts() {
    if (!chamber.synth.audio) return;
    if (!buses) {
      buses = [1, 2, 4]
        .map((i) => chamber.interplay.returns[i])
        .map((p) => {
          const g = chamber.synth.audio.createGain();
          g.connect(p);
          return g;
        });
      noiseBuffer = chamber.synth.audio.createBuffer(
        1,
        Math.ceil(chamber.synth.audio.sampleRate * 0.4),
        chamber.synth.audio.sampleRate,
      );
      let seed = 137;
      const a = noiseBuffer.getChannelData(0);
      for (let i = 0; i < a.length; i++) {
        seed = (48271 * seed) % 2147483647;
        a[i] = (2 * seed) / 2147483647 - 1;
      }
    }
    buses.forEach((b, i) =>
      b.gain.setTargetAtTime(
        +(i ? chamber.ink.graph : chamber.ink.orbit),
        chamber.synth.audio.currentTime,
        0.01,
      ),
    );
  }
  function walk(n, size = 24) {
    const sites = [1];
    for (let i = 0; i < size; i++) sites.push((sites[i] * chamber.ink.mod) % n);
    return sites;
  }
  // These labels belong exclusively to the incidence diagram and its
  // percussion. The spectral worker has no access to arithmetic checks.
  const labels = [];
  let checked = 1;
  function sieveNodes(end) {
    const stop = Math.floor(Math.sqrt(end));
    while (checked < stop) {
      checked++;
      if (chamber.crests.firstDivisor(checked) === checked) labels.push(checked);
    }
    return labels.filter((p) => p <= stop);
  }
  function edges(x, ps) {
    return chamber.affine.zeroLocus(x, ps).filter((p) => x > p);
  }
  function scoreParts(L) {
    const beat = L.duration / L.ticks,
      sites = walk(L.x, Math.max(24, L.ticks + 4)),
      seen = new Set([1]);
    L.sites = sites;
    L.hits = [];
    L.answers = [];
    const first = L.x % (sites.length - L.ticks);
    for (let i = 0; i < first; i++) seen.add(sites[i]);
    for (let j = 0; j < L.ticks; j++) {
      const i = first + j,
        a = sites[i],
        b = sites[i + 1],
        len = Math.abs(Math.sin((chamber.ink.pi * (b - a)) / L.x));
      const back = seen.has(b);
      seen.add(b);
      const type = back || len > 0.84 ? 0 : b < a ? 1 : 2;
      const at =
        beat * (j + (j && !back && b % 2 ? 0.18 * (1 - L.feel.lock) : 0) + (j % 2 ? L.feel.swing : 0));
      const duration = Math.min(beat * 0.78, [0.23, 0.14, 0.09][type], L.duration - at);
      L.hits.push({
        a,
        b,
        at,
        duration,
        type,
        len,
        amp: (back ? 0.94 : 0.53 + 0.42 * len) * (j ? 0.82 : 1),
      });
    }
    // Each voice enters on the offbeat. Choose a nontrivial incident
    // edge, preferring a different divisor from the preceding answer.
    const ps = sieveNodes(L.a.target);
    let last = 0;
    for (let j = 0; j < L.gap - 1; j += 2) {
      const candidates = [];
      for (let m = L.x + 1 + j; m <= Math.min(L.x + 2 + j, L.a.target - 1); m++)
        for (const p of edges(m, ps))
          candidates.push({
            p,
            m,
          });
      if (!candidates.length) continue;
      const edge = candidates.sort((a, b) => +(a.p === last) - +(b.p === last) || b.p - a.p)[0];
      last = edge.p;
      const degree = edges(edge.m, ps).length;
      const rank = ps.indexOf(edge.p),
        q = edge.m / edge.p;
      let index = chamber.windowProfile.clamp(
        ((2 * rank + (q % 5) + degree) % 8) + (L.A.lead < 7 ? 9 : 2) + L.feel.shift,
        0,
        20,
      );
      if (L.feel.lock > 0.48) {
        const center = index;
        index = chamber.synth.notes
          .map((_, i) => i)
          .filter((i) =>
            [0, 5, 7].includes((chamber.synth.notes[i] - chamber.synth.notes[L.A.lead] + 48) % 12),
          )
          .sort((a, b) => Math.abs(a - center) - Math.abs(b - center))[0];
      }
      const at = beat * (j * 0.5 + L.feel.answer);
      L.answers.push({
        ...edge,
        index,
        at,
        channel: L.answers.length % 2 ? 'answer2' : 'answer',
        duration: Math.min(L.duration - at, beat * (0.7 + 0.09 * degree)),
      });
    }
  }
  function envValue(e, u, drum) {
    if (u <= 0 || u >= 1) return 0;
    const a = drum ? 0.06 : 0.14;
    if (u < a) return u / a;
    const v = (u - a) / (1 - a);
    return (
      Math.exp(-(drum ? 4.4 : 1.35) * v) *
      (1 - chamber.time.ease(chamber.windowProfile.clamp((v - 0.64) / 0.36, 0, 1)))
    );
  }
  function partEvent(L, e, drum, when) {
    const start = L.begin + e.at,
      end = start + e.duration,
      t = Math.max(when, start);
    if (t + 0.004 >= end) return;
    const env = chamber.synth.audio.createGain(),
      nodes = [];
    env.connect(buses[drum ? 0 : e.channel === 'answer' ? 1 : 2]);
    const gain = drum ? e.amp * 0.92 : 0.47;
    env.gain.setValueAtTime(0, t);
    for (let j = 1; j <= 32; j++) {
      const s = chamber.time.blend(t, end, j / 32);
      env.gain.linearRampToValueAtTime(gain * envValue(e, (s - start) / e.duration, drum), s);
    }
    function tone(f, to, v, kind = 'sine') {
      const o = chamber.synth.audio.createOscillator(),
        g = chamber.synth.audio.createGain();
      o.type = kind;
      chamber.interplay.tuneNode(o, drum ? 1 : 2);
      chamber.temporal.temporalRamp(
        o.frequency,
        t,
        end,
        L,
        (x) => chamber.temporal.eventTime(e, L, x),
        (u) => f * (to / f) ** Math.min(1, u / 0.56),
      );
      g.gain.value = v;
      o.connect(g).connect(env);
      nodes.push(o);
    }
    if (drum) {
      if (e.type === 0) tone(136 + 64 * e.len, 49 + 15 * e.len, 1.18);
      else {
        const src = chamber.synth.audio.createBufferSource(),
          filter = chamber.synth.audio.createBiquadFilter(),
          g = chamber.synth.audio.createGain();
        chamber.interplay.tuneNode(src, 1);
        src.buffer = noiseBuffer;
        chamber.temporal.temporalRamp(
          src.playbackRate,
          t,
          end,
          L,
          (x) => chamber.temporal.eventTime(e, L, x),
          () => 1,
        );
        filter.type = e.type === 1 ? 'bandpass' : 'highpass';
        filter.frequency.value = e.type === 1 ? 1550 + 800 * e.len : 5300 + 1600 * e.len;
        g.gain.value = e.type === 1 ? 0.79 : 0.3;
        src.connect(filter).connect(g).connect(env);
        nodes.push(src);
        if (e.type === 1) tone(295, 174, 0.52, 'triangle');
        else tone(810 + 610 * e.len, 760 + 610 * e.len, 0.23);
      }
    } else {
      const f = 110 * 2 ** (chamber.synth.notes[e.index] / 12);
      tone(f, f, 0.87, 'triangle');
      tone(2 * f, 2 * f, 0.11);
    }
    const item = {
      env,
      nodes,
      kind: drum ? 'drums' : 'answer',
      L,
      e,
    };
    chamber.time.strikes.push(item);
    nodes[0].onended = () => {
      env.disconnect();
      chamber.time.strikes = chamber.time.strikes.filter((s) => s !== item);
    };
    for (const o of nodes) {
      o.start(t);
      o.stop(end + 0.002);
    }
  }
  function partState(events, seconds, drum) {
    const e = events.find((e) => seconds >= e.at && seconds < e.at + e.duration);
    if (!e) return null;
    const u = (seconds - e.at) / e.duration;
    return {
      ...e,
      u,
      level: envValue(e, u, drum),
    };
  }
  function traceEvent(a, b, event) {
    const l = event.type == null ? 1 : 0;
    const { level, u } = event;
    const p = chamber.frameBody.bowed(a, b, l, chamber.time.ease(u));
    chamber.ink.path(chamber.frameBody.line(a, b, l), 1.1 + 2 * level, 0.85);
    chamber.ink.path(chamber.frameBody.line(a, b, l, chamber.time.ease(u)), 1.9 + level);
    chamber.ink.dot(a, 3.2 + 2.2 * level, false);
    chamber.ink.dot(b, 2.2 + 2 * level);
    chamber.ink.dot(p, 3 + 3 * level, false);
    chamber.ink.dot(p, 1.6 + level);
  }
  return {
    edges,
    sieveNodes,
    envValue,
    scoreParts,
    mixParts,
    partEvent,
    partState,
    walk,
    traceEvent,
  };
}

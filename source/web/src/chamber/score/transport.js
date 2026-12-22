import { ticksForGap } from '../../domain/score-map.js';

export function createTransport(chamber) {
  function nextLeg(x, viewStart, turn = 0) {
    const a = chamber.score.minimum(x);
    if (!a.locked) return null;
    if (x >= chamber.score.finishAt) return null;
    const y = a.target,
      b = chamber.score.minimum(y);
    if (!b.locked) return null;
    let dest = viewStart;
    if (y > viewStart + chamber.windowProfile.span * 0.78)
      dest = chamber.windowProfile.clamp(
        y - chamber.windowProfile.span * 0.28,
        2,
        Math.min(x, chamber.score.limit - chamber.windowProfile.span),
      );
    // The phrase ending uses the spectral gap across the boundary.
    const gap = a.target - x,
      ticks = ticksForGap(gap);
    return {
      x,
      y,
      a,
      b,
      from: viewStart,
      dest,
      A: chamber.partials.levelsAt(x, a),
      B: chamber.partials.levelsAt(y, b),
      gap,
      ticks,
      answers: [],
      turn,
      rotation: 0.045 + 0.026 * ticks,
    };
  }
  const morphAt = (t) => chamber.time.ease(chamber.windowProfile.clamp((t - 0.12) / 0.88, 0, 1));
  function amplitude(t, L) {
    const s = t * L.duration;
    if (s <= 0 || s >= L.gate) return 0;
    if (s < L.attack) return s / L.attack;
    const p = (s - L.attack) / (L.gate - L.attack);
    return (
      (0.28 + 0.72 * Math.exp(-5 * p)) *
      (1 - chamber.time.ease(chamber.windowProfile.clamp((p - 0.72) / 0.28, 0, 1)))
    );
  }
  function schedule(L, when, offset = 0) {
    L.feel ??= chamber.interplay.phrase();
    if (!L.prepared) {
      chamber.echoes.prepare(L);
      chamber.duets.schedule(L);
    }
    chamber.anticipation.predict(L, when);
    if (!L.adjusted && L.forecast) {
      L.adjusted = true;
      chamber.horizon.schedule(L);
    }
    const timing = chamber.score.dayTiming(L);
    L.feel = timing.feel;
    L.duration = timing.duration;
    L.gate = L.duration * (1 - L.feel.gate / L.ticks);
    L.attack = Math.min(0.036, L.gate * 0.25);
    L.begin = when - offset * L.duration;
    L.end = L.begin + L.duration;
    chamber.counterpoint.scoreParts(L);
    chamber.echoes.arrange(L);
    chamber.duets.arrange(L);
    const joint = L.sequence?.v;
    if (joint) {
      for (const e of L.answers) e.index = chamber.windowProfile.clamp(e.index + joint.reply, 0, 20);
      for (const h of L.hits) h.amp = chamber.windowProfile.clamp(h.amp * joint.gain, 0.1, 1.15);
    }
    if (!chamber.synth.audio) return;
    chamber.counterpoint.mixParts();
    chamber.spatial.routes(L, when);
    chamber.temporal.timeVoices(L, when);
    for (const e of L.hits) chamber.counterpoint.partEvent(L, e, true, when);
    for (const e of L.answers) chamber.counterpoint.partEvent(L, e, false, when);
    // Use the same eased progression for the harmony and the mesh.
    for (let k = 0; k <= 16; k++) {
      const t = chamber.time.blend(offset, 1, k / 16),
        f = morphAt(t);
      const at = when + ((L.end - when) * k) / 16;
      chamber.interplay.shiftHarmony(L, t, at, k === 0);
      chamber.synth.voices.forEach((g, i) => {
        const gain = 0.44 * Math.sqrt(chamber.time.blend(L.A.chord[i] ** 2, L.B.chord[i] ** 2, f));
        if (!k) g.setValueAtTime(gain, at);
        else g.linearRampToValueAtTime(gain, at);
      });
    }
    const end = L.begin + L.gate;
    if (end <= when + 0.006) return;
    const hz = 110 * 2 ** (chamber.synth.notes[L.A.lead] / 12);
    const env = chamber.synth.audio.createGain();
    env.connect(chamber.interplay.returns[3]);
    env.connect(chamber.beats.lead);
    env.gain.setValueAtTime(0, when);
    const attack = Math.min(end - 0.001, Math.max(when + 0.005, L.begin + L.attack));
    for (let k = 0; k <= 32; k++) {
      const time = chamber.time.blend(attack, end, k / 32);
      env.gain.linearRampToValueAtTime(
        amplitude((time - L.begin) / L.duration, L) *
          (joint?.gain ?? 1) *
          (L.duet ? L.duet.pair.phrase[L.duet.step % 4].accent : 1),
        time,
      );
    }
    const item = {
      env,
      nodes: [],
      kind: 'lead',
      L,
    };
    chamber.time.strikes.push(item);
    for (const [ratio, volume] of [
      [1, 0.96],
      [2, 0.18],
      [3, 0.06],
    ]) {
      const o = chamber.synth.audio.createOscillator(),
        g = chamber.synth.audio.createGain();
      chamber.interplay.tuneNode(o, 3);
      chamber.temporal.temporalRamp(
        o.frequency,
        when,
        end,
        L,
        (t) => -t,
        () => hz * ratio,
      );
      g.gain.value = volume;
      o.connect(g).connect(env);
      o.start(when);
      o.stop(end + 0.004);
      item.nodes.push(o);
    }
    item.nodes[0].onended = () => {
      env.disconnect();
      chamber.time.strikes = chamber.time.strikes.filter((s) => s !== item);
    };
  }
  function hush() {
    if (!chamber.synth.audio) return;
    const t = chamber.synth.audio.currentTime;
    chamber.interplay.clearTime(t);
    for (const g of chamber.synth.voices) {
      g.cancelScheduledValues(t);
      g.setTargetAtTime(0, t, 0.012);
    }
    for (const { env, nodes } of chamber.time.strikes) {
      env.gain.cancelScheduledValues(t);
      env.gain.setTargetAtTime(0, t, 0.012);
      for (const o of nodes) o.stop(t + 0.06);
    }
    chamber.time.strikes = [];
  }
  function selectWindow(t) {
    const { x, y, a, b, from, dest } = chamber.time.leg;
    const f = morphAt(t),
      u = f;
    chamber.crests.cursor = chamber.time.blend(x, y, u);
    chamber.windowProfile.start = chamber.time.blend(from, dest, u);
    chamber.windowProfile.shape.low = 0;
    chamber.windowProfile.shape.high = chamber.time.blend(a.required, b.required, f);
    const g = u === 1 ? b : a;
    chamber.ink.guide = {
      ...g,
      delta: (chamber.windowProfile.tau * chamber.crests.cursor) / chamber.windowProfile.shape.high,
      visible:
        g.target >= chamber.windowProfile.start &&
        g.target <= chamber.windowProfile.start + chamber.windowProfile.span,
    };
    const key = [
      chamber.crests.cursor,
      chamber.windowProfile.shape.high,
      chamber.windowProfile.start,
      chamber.windowProfile.span,
    ].join('/');
    if (chamber.score.lastWave !== key) {
      chamber.windowProfile.spectrum();
      chamber.score.lastWave = key;
    }
    return f;
  }
  function position(t) {
    const { A, B } = chamber.time.leg;
    const f = selectWindow(t);
    chamber.time.motion.turn =
      chamber.time.leg.turn + chamber.time.leg.rotation * (0.28 * t + 0.72 * chamber.time.ease(t));
    chamber.time.motion.pulse = amplitude(t, chamber.time.leg) * chamber.interplay.layers[3].gain;
    chamber.time.motion.hit = chamber.counterpoint.partState(
      chamber.time.leg.hits,
      t * chamber.time.leg.duration,
      true,
    );
    chamber.time.motion.answer = chamber.counterpoint.partState(
      chamber.time.leg.answers,
      t * chamber.time.leg.duration,
      false,
    );
    chamber.time.motion.bands = A.chord.map((v, i) =>
      Math.sqrt(chamber.time.blend(v * v, B.chord[i] ** 2, f)),
    );
    chamber.time.motion.lead = A.lead;
    chamber.time.motion.tilt =
      0.085 * Math.sin(chamber.time.motion.turn * 1.7) +
      0.045 * (chamber.time.blend(A.lead, B.lead, f) / 10 - 1) +
      0.018 * chamber.time.motion.pulse;
    chamber.time.motion.lift =
      0.026 * chamber.time.motion.pulse + 0.009 * Math.sin(2 * chamber.time.motion.turn);
  }
  // Schedule ahead so audio timing does not depend on the display frame rate.
  function fillQueue() {
    if (!chamber.time.running) return;
    // The audio clock can continue while display frames are throttled.
    if (!chamber.equalizer.ready()) return hold();
    let last = chamber.time.queue.at(-1);
    while (last && last.end < chamber.time.clock() + 0.36 && chamber.time.queue.length < 8) {
      const next = nextLeg(last.y, last.dest, last.turn + last.rotation);
      if (!next) break;
      schedule(next, Math.max(last.end, chamber.time.clock() + 0.004));
      chamber.time.queue.push(next);
      last = next;
    }
  }
  // Leave the analyser alive while the score is held. Discard look-ahead
  // reservations and automation, never complete a gap that was not heard.
  function hold() {
    if (!chamber.time.running) return;
    chamber.synth.allowOutput(false);
    chamber.equalizer.invalidate();
    chamber.time.running = false;
    chamber.foresight.reset();
    chamber.echoes.rewind(false);
    chamber.time.queue = [];
    chamber.spatial.resetRoutes();
    hush();
    chamber.view.paint();
  }
  function begin() {
    chamber.time.running = true;
    const now = chamber.time.clock();
    for (const g of chamber.synth.voices) {
      g.cancelScheduledValues(now);
      g.setValueAtTime(0, now);
    }
    schedule(chamber.time.leg, now + 0.025, chamber.time.leg.elapsed || 0);
    chamber.time.queue = [chamber.time.leg];
    chamber.synth.allowOutput(true);
    fillQueue();
  }
  function advance() {
    if (!chamber.time.armed) return;
    chamber.time.frame = requestAnimationFrame(advance);
    if (!chamber.equalizer.ready()) return hold();
    if (!chamber.time.running) {
      begin();
      if (!chamber.time.running) return;
    }
    const now = chamber.time.clock();
    while (chamber.time.queue.length > 1 && chamber.time.queue[1].begin <= now)
      chamber.echoes.complete(chamber.time.queue.shift());
    chamber.time.leg = chamber.time.queue[0];
    chamber.partials.prefetch();
    if (now >= chamber.time.leg.end && chamber.time.leg.y === chamber.score.finishAt) {
      chamber.time.leg.elapsed = 1;
      position(1);
      chamber.echoes.complete(chamber.time.leg);
      pause(true);
      chamber.crests.cursor = chamber.score.finishAt;
      chamber.view.refresh();
      return;
    }
    if (now > chamber.time.leg.end + 0.5 && chamber.time.queue.length === 1) {
      pause();
      return;
    }
    const t = chamber.windowProfile.clamp((now - chamber.time.leg.begin) / chamber.time.leg.duration, 0, 1);
    chamber.time.leg.elapsed = t;
    position(t);
    chamber.partials.present();
    chamber.equalizer.step();
    if (!chamber.equalizer.frame) return hold();
    chamber.view.draw();
  }
  function pause(clear = false) {
    chamber.time.armed = false;
    chamber.microphone.stop();
    chamber.foresight.reset();
    chamber.time.running = false;
    cancelAnimationFrame(chamber.time.frame);
    clearInterval(chamber.time.timer);
    chamber.echoes.rewind(clear);
    chamber.time.queue = [];
    chamber.spatial.resetRoutes();
    hush();
    if (clear) {
      chamber.ink.yaw += chamber.time.motion.turn;
      chamber.time.leg = null;
      Object.assign(chamber.time.motion, {
        hit: null,
        answer: null,
        bands: null,
        turn: 0,
        tilt: 0,
        pulse: 0,
        lift: 0,
      });
    }
    if (chamber.synth.playing) chamber.synth.sound(false);
    chamber.view.paint();
  }
  function toggle() {
    if (chamber.time.armed) {
      pause();
      return;
    }
    if (!chamber.time.leg) {
      if (chamber.windowProfile.elliptic) {
        chamber.score.eShape = chamber.windowProfile.shape;
        chamber.windowProfile.shape = chamber.score.zShape;
        chamber.windowProfile.bindBank(false);
      }
      chamber.score.automatic = true;
      chamber.crests.stepped = false;
      chamber.windowProfile.shape = chamber.windowProfile.init();
      chamber.windowProfile.shape.low = 0;
      chamber.time.toneCache.clear();
      let x = chamber.resolutionStudy.cursorCell();
      if (!chamber.score.passes(x)) x = chamber.score.minimum(x).target;
      if (!x || x >= chamber.score.finishAt) {
        x = chamber.windowProfile.xmin;
        chamber.crests.cursor = x;
        chamber.windowProfile.start = 2;
      }
      chamber.windowProfile.span = chamber.windowProfile.clamp(chamber.windowProfile.span, 160, 196);
      if (
        x < chamber.windowProfile.start ||
        x > chamber.windowProfile.start + chamber.windowProfile.span * 0.85
      )
        chamber.windowProfile.start = chamber.windowProfile.clamp(
          x - chamber.windowProfile.span * 0.28,
          2,
          chamber.score.limit - chamber.windowProfile.span,
        );
      chamber.time.leg = nextLeg(x, chamber.windowProfile.start);
      if (!chamber.time.leg) return;
    }
    chamber.time.armed = true;
    selectWindow(chamber.time.leg.elapsed || 0);
    chamber.partials.present();
    chamber.partials.openSpectralWorker();
    chamber.partials.prefetch();
    chamber.synth.sound(true);
    chamber.view.paint();
    chamber.time.timer = setInterval(fillQueue, 45);
    // Permission and the first live prediction both precede scheduling.
    void chamber.microphone.start();
    chamber.time.frame = requestAnimationFrame(advance);
  }
  return {
    amplitude,
    morphAt,
    hold,
    pause,
    toggle,
  };
}

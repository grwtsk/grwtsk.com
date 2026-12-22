export function createSpatial(chamber) {
  const session = {};
  // One metre per model unit. The orthographic camera has no physical
  // focal distance, so zoom controls the listening radius separately.
  session.space = null;
  const axes = ['X', 'Y', 'Z'];
  function vectorParams(node, key, v, time, mode) {
    const data = v.toArray();
    axes.forEach((a, i) => {
      const p = node[key + a];
      if (mode === 'follow') p.setTargetAtTime(data[i], time, 0.013);
      else if (mode === 'ramp') p.linearRampToValueAtTime(data[i], time);
      else p.setValueAtTime(data[i], time);
    });
  }
  function panner() {
    const p = chamber.synth.audio.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = 0.82;
    p.maxDistance = 14;
    p.rolloffFactor = 0.63;
    p.coneInnerAngle = 360;
    p.coneOuterAngle = 360;
    p.channelCount = 1;
    p.channelCountMode = 'explicit';
    p.connect(chamber.synth.output);
    p.connect(chamber.acoustics.room.input);
    return p;
  }
  function createSpace() {
    chamber.acoustics.buildChamber();
    session.space = {
      bands: chamber.synth.notes.map(panner),
      lead: panner(),
      drums: panner(),
      answer: panner(),
      answer2: panner(),
      ready: false,
    };
    const limiter = chamber.synth.audio.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.knee.value = 4;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.13;
    const trim = chamber.synth.audio.createGain();
    trim.gain.value = 1.17;
    const finalMix = chamber.acoustics.knee(0.28, 0.42);
    chamber.synth.output
      .connect(trim)
      .connect(limiter)
      .connect(finalMix)
      .connect(chamber.synth.gate)
      .connect(chamber.synth.audio.destination);
    chamber.adaptation.monitor(chamber.synth.gate);
  }
  function followCamera() {
    if (!session.space || !chamber.synth.playing) return;
    const now = chamber.synth.audio.currentTime,
      mode = session.space.ready ? 'follow' : 'place';
    const eye = chamber.ink.cam.position.clone().normalize(),
      forward = eye.clone().negate();
    const up = new chamber.ink.V(0, 1, 0).applyQuaternion(chamber.ink.cam.quaternion);
    const radius = 0.98 + 1.04 / Math.pow(chamber.ink.zoom * (1 + 0.022 * chamber.time.motion.pulse), 1.25);
    const listener = chamber.synth.audio.listener;
    vectorParams(
      listener,
      'position',
      eye.multiplyScalar(radius).addScaledVector(up, -chamber.time.motion.lift),
      now,
      mode,
    );
    vectorParams(listener, 'forward', forward, now, mode);
    vectorParams(listener, 'up', up, now, mode);
    session.space.eye = eye.clone();
    session.space.ready = true;
  }
  function surfacePoint(i, axis, r, h) {
    const a = i * chamber.ink.pi * (3 - Math.sqrt(5));
    return chamber.ink.polar(a, chamber.skin.radius(a, r, h), h).add(axis);
  }
  function followSurface(axis, yOf) {
    const bins = new Map(),
      pitch = chamber.windowProfile.elliptic ? chamber.synth.ePitch : chamber.synth.zPitch;
    for (const k of chamber.windowProfile.active) {
      const b = pitch[k],
        g = chamber.windowProfile.Z[k],
        w = chamber.equalizer.weights[k] ** 2;
      const bin = bins.get(b) ?? { moment: 0, total: 0, mass: 0, points: [] };
      bin.moment += w * g;
      bin.total += w;
      bins.set(b, bin);
    }
    // Keep the original parallel as the reference for each packed word.
    if (!chamber.windowProfile.elliptic) {
      for (const [band, bin] of bins) {
        const rank = chamber.affine.rank(band);
        if (!rank) continue;
        const g = chamber.ordinates[rank - 1];
        if (chamber.windowProfile.widthAt(g) > 0)
          bin.moment = chamber.time.blend(bin.moment, g * bin.total, 0.25);
      }
    }
    // A frequency can support several zeros, and several zeros can share
    // a voice. Keep every point for drawing. Sum in Cartesian space so a
    // cluster straddling the seam never moves its panner to the opposite side.
    for (const mode of chamber.equalizer.frame?.points ?? []) {
      const bin = bins.get(mode.pitch);
      if (!bin || !(mode.power > 0)) continue;
      const angle = 0.12 + (chamber.windowProfile.tau - 0.24) * mode.frequency;
      const y = yOf(mode.height);
      const at = radius => chamber.ink.polar(angle, radius, y).add(axis);
      const point = at(0.405 + 0.19 * mode.precision);
      bin.points.push({ angle, point, strength: mode.strength });
      bin.source ??= new chamber.ink.V();
      bin.source.addScaledVector(point, mode.power);
      bin.mass += mode.power;
      if (!bin.peak || mode.power > bin.peak.power) {
        const r = 0.4 * chamber.windowProfile.widthAt(mode.height);
        bin.peak = {
          power: mode.power, angle, point,
          wall: at(chamber.skin.radius(angle, r, y)),
          limit: at(0.405 + 0.19 * mode.resolution),
        };
      }
    }
    for (const bin of bins.values()) {
      if (bin.source) bin.source.divideScalar(bin.mass);
    }
    if (!session.space || !chamber.synth.playing) return bins;
    const now = chamber.synth.audio.currentTime;
    session.space.bands.forEach((p, i) => {
      const bin = bins.get(i);
      // If a pitch is still fading after its band exits, let it leave
      // through the appropriate endpoint of the lathe.
      const g = bin
        ? bin.moment / bin.total
        : pitch.indexOf(i) < (chamber.windowProfile.active[0] ?? 0)
          ? chamber.windowProfile.shape.low
          : chamber.windowProfile.shape.high;
      const point = bin?.source ?? surfacePoint(i, axis, 0.4 * chamber.windowProfile.widthAt(g), yOf(g));
      vectorParams(p, 'position', point, now, p.placed ? 'follow' : 'place');
      p.placed = true;
    });
    return bins;
  }
  function sceneLoc(x, r, y, left) {
    const t = (x - left) / chamber.windowProfile.span;
    const a = 0.12 + 5.99 * t;
    if (chamber.windowProfile.radial) return chamber.frameBody.hoop(2, a, r, y);
    const u = chamber.frameBody.sample(2, a);
    return new chamber.ink.V((t - 0.5) * 2.55, y + 0.12 * u, (r - 0.75) * 1.75 + 0.095 * u);
  }
  const orbitPoint = (j, n, kick) =>
    chamber.frameBody.hoop(
      0,
      (chamber.windowProfile.tau * j) / n,
      0.465 + 0.025 * kick,
      -0.17 + 0.052 * kick,
    );
  const sievePoint = (p, ps, reply) =>
    chamber.frameBody.hoop(
      1,
      (chamber.windowProfile.tau * ps.indexOf(p)) / ps.length,
      0.55,
      -0.065 + 0.12 * reply,
    );
  function spatialPoint(L, e, kind, u) {
    const s = e.at + u * e.duration,
      t = chamber.windowProfile.clamp(s / L.duration, 0, 1);
    const f = chamber.transport.morphAt(t),
      left = chamber.time.blend(L.from, L.dest, f);
    if (kind === 'lead')
      return sceneLoc(
        chamber.time.blend(L.x, L.y, f),
        0.795,
        0.44 + 0.055 * chamber.transport.amplitude(t, L),
        left,
      );
    const drum = kind === 'drums',
      level = chamber.counterpoint.envValue(e, u, drum);
    if (drum)
      return chamber.frameBody.bowed(
        orbitPoint(e.a, L.x, level),
        orbitPoint(e.b, L.x, level),
        0,
        chamber.time.ease(u),
      );
    const ps = chamber.counterpoint.sieveNodes(Math.max(left + chamber.windowProfile.span, e.m));
    return chamber.frameBody.bowed(
      sievePoint(e.p, ps, level),
      sceneLoc(e.m, 1.045, -0.22, left),
      1,
      chamber.time.ease(u),
    );
  }
  // Schedule in world coordinates. The listener can rotate independently
  // even after a fast drum stroke has been sent to the audio thread.
  function route(L, e, kind, when) {
    const start = L.begin + e.at,
      end = start + e.duration;
    if (end <= when) return;
    const a = Math.max(start, when),
      steps = Math.max(12, Math.ceil((end - a) * 80));
    const p = session.space[kind];
    for (let j = 0; j <= steps; j++) {
      const time = chamber.time.blend(a, end, j / steps),
        u = chamber.windowProfile.clamp((time - start) / e.duration, 0, 1);
      vectorParams(p, 'position', spatialPoint(L, e, kind, u), time, j ? 'ramp' : 'place');
    }
  }
  function routes(L, when) {
    if (!session.space) return;
    route(
      L,
      {
        at: 0,
        duration: L.gate,
      },
      'lead',
      when,
    );
    for (const hit of L.hits) route(L, hit, 'drums', when);
    for (const answer of L.answers) route(L, answer, answer.channel, when);
  }
  session.lastRouteUpdate = -1;
  function resetRoutes(replay = false) {
    if (!session.space) return;
    const now = chamber.synth.audio.currentTime;
    for (const p of [session.space.lead, session.space.drums, session.space.answer, session.space.answer2])
      for (const a of axes) p['position' + a].cancelScheduledValues(now);
    if (replay) for (const L of chamber.time.queue) routes(L, now);
  }
  return Object.assign(session, {
    orbitPoint,
    sievePoint,
    vectorParams,
    resetRoutes,
    createSpace,
    routes,
    panner,
    sceneLoc,
    followCamera,
    followSurface,
    surfacePoint,
  });
}

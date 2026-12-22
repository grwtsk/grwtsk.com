import { phase } from '../score/predictor.js';
import * as THREE from 'three';
import { userBands } from '../../domain/affine.js';
export function createView(chamber) {
  function refresh(keepWindow = false) {
    if (!chamber.windowProfile.elliptic && chamber.score.automatic) chamber.score.syncAuto(keepWindow);
    else {
      chamber.score.cancel();
      chamber.windowProfile.spectrum();
      if (chamber.windowProfile.elliptic) chamber.crests.locateCrests();
      chamber.ink.guide = chamber.windowProfile.elliptic
        ? chamber.resolutionStudy.resolution(performance.now() + 7)
        : {
            delta: (chamber.windowProfile.tau * chamber.crests.cursor) / chamber.windowProfile.shape.high,
          };
    }
    chamber.partials.present();
    chamber.synth.tune();
    paint();
  }
  let pendingPaint;
  function cancelPaint() {
    cancelAnimationFrame(pendingPaint);
  }
  function paint() {
    if (chamber.time.running || chamber.lifetime.aborted) return;
    if (!chamber.ink.dirty) {
      chamber.ink.dirty = true;
      pendingPaint = requestAnimationFrame(draw);
    }
  }
  function draw() {
    const { ink: pen, windowProfile: profile, time: clock, temporal, pressure, crests } = chamber;
    pen.dirty = false;
    if (chamber.lifetime.aborted) return;
    chamber.onFrame({
      dark: pen.dark,
      running: clock.running,
      muted: clock.muted,
      orbit: pen.orbit,
      graph: pen.graph,
      inspectWaves: pressure.inspectWaves,
      solo: pen.solo,
      radial: profile.radial,
      elliptic: profile.elliptic,
      cursor: crests.cursor,
      anchor: clock.leg?.x ?? crests.cursor,
      phase: clock.leg?.elapsed ?? 0,
      pending: chamber.score.pending && !pen.guide.locked,
      knots: profile.frame?.samples,
      windowKey: JSON.stringify(profile.shape),
    });
    if (chamber.synth.playing && !clock.running && !pen.svg) paint();
    if (pen.guide.pending) {
      pen.guide = chamber.resolutionStudy.resolution(performance.now() + 5);
      if (pen.guide.pending) paint();
    }
    pen.W = chamber.field.clientWidth;
    pen.D = chamber.field.clientHeight;
    if (!pen.W || !pen.D) return;
    pen.dpr = Math.min(3, Math.max(1.5, devicePixelRatio));
    if (
      chamber.field.width !== Math.round(pen.W * pen.dpr) ||
      chamber.field.height !== Math.round(pen.D * pen.dpr)
    ) {
      chamber.field.width = Math.round(pen.W * pen.dpr);
      chamber.field.height = Math.round(pen.D * pen.dpr);
    }
    pen.ctx.setTransform(chamber.field.width / pen.W, 0, 0, chamber.field.height / pen.D, 0, 0);
    pen.ctx.lineJoin = pen.ctx.lineCap = 'round';
    pen.bg = pen.dark ? '#1E1E1E' : '#FFFFFF';
    pen.ink = pen.dark ? '#FFFFFF' : '#1E1E1E';
    pen.ctx.globalAlpha = 1;
    pen.ctx.fillStyle = pen.bg;
    pen.ctx.fillRect(0, 0, pen.W, pen.D);
    const azimuth = pen.yaw,
      elevation = profile.clamp(
        pen.tilt + clock.motion.tilt + (pressure.inspectWaves ? (pressure.horizontal ? 0.26 : -0.31) : 0),
        0.07,
        1.5,
      );
    pen.cam.position.copy(pen.polar(azimuth, 6 * Math.cos(elevation), 6 * Math.sin(elevation)));
    pen.cam.lookAt(0, 0, 0);
    pen.cam.updateMatrixWorld();
    chamber.spatial.followCamera();
    pen.scale =
      pen.zoom *
      (chamber.skin.enabled ? 1 + 0.022 * clock.motion.pulse : 1) *
      Math.min(
        pen.W / (profile.radial ? 2.82 : 4.16),
        pen.D /
          (profile.radial ? Math.max(2.03, 2.81 * Math.sin(pen.tilt) + 0.69 * Math.cos(pen.tilt)) : 3.45),
      );
    pen.cx = pen.W / 2;
    pen.cy = pen.D / 2 + pen.scale * ((profile.radial ? 0.011 : 0.08) - clock.motion.lift);
    pen.handles = [];
    const axis = new pen.V(profile.radial ? 0 : -1.54, 0, profile.radial ? 0 : -0.35);
    const at = (r, y) => pen.polar(azimuth + pen.pi / 2, r, y).add(axis);
    const ceiling = profile.elliptic ? 330 : profile.H;
    // Magnify the active interval affinely, keeping the cubic exact.
    chamber.anticipation.step();
    chamber.adaptation.step();
    chamber.beats.step();
    chamber.archive.step();
    chamber.foresight.step();
    chamber.skin.step();
    chamber.frameBody.step();
    chamber.exchange.step();
    chamber.interplay.step();
    chamber.echoes.listen();
    const baseExtent = profile.elliptic
      ? profile.shape.high / 330
      : 0.23 + 0.77 * Math.pow(profile.shape.high / profile.H, 0.72);
    const extent = profile.clamp(baseExtent * (1 + chamber.skin.stretch), 0.001, 1);
    const yOf = (g) =>
      0.045 +
      0.92 *
        (g <= profile.shape.high
          ? (extent * g) / profile.shape.high
          : extent + ((1 - extent) * (g - profile.shape.high)) / (ceiling - profile.shape.high));
    const cuts = pen.seq(180, (t) => profile.start + t * profile.span);
    const inside = (x) => x >= profile.start && x <= profile.start + profile.span;
    if (profile.radial && !pressure.inspectWaves && !pen.solo) {
      pen.ring(1.13, -0.23, 1.3);
      pen.ring(1.05, -0.23, 0.75);
      // One tick per integer cell. No fixed ornamental subdivisions.
      for (let x = Math.ceil(profile.start); x <= profile.start + profile.span; x++) {
        const a = pen.angle(x);
        pen.path([pen.rimPoint(a, 1.05, -0.23), pen.rimPoint(a, 1.13, -0.23)], 0.7, 0.64);
      }
    }
    const hit = pen.orbit && clock.leg ? clock.motion.hit : null,
      answer = pen.graph && clock.leg ? clock.motion.answer : null;
    const kick = (hit?.level || 0) * chamber.interplay.layers[1].gain,
      reply = (answer?.level || 0) * chamber.interplay.layers[2].gain;
    const n = clock.leg ? clock.leg.x : profile.clamp(Math.round(crests.cursor), 2, chamber.score.xmax);
    const site = (j) => chamber.spatial.orbitPoint(j, n, kick);
    const points = pen.orbit ? (clock.leg?.sites || chamber.counterpoint.walk(n)).map(site) : [],
      links = [];
    if (pen.orbit && !pressure.inspectWaves && !pen.solo) {
      pen.path(
        pen.seq(Math.min(n, 600), (t) => site(t * n)),
        0.85 + 0.9 * kick,
      );
      for (let i = 0; i < n; i += Math.ceil(n / 600)) pen.dot(site(i), n > 350 ? 0.4 : n > 90 ? 0.8 : 1.6);
      for (let i = 1; i < points.length; i++)
        pen.path(chamber.frameBody.line(points[i - 1], points[i], 0), 0.95, 0.82);
      pen.dot(site(pen.mod % n), 5, false, 'base');
    }
    const ints = pen
      .seq(
        Math.max(0, Math.floor(profile.start + profile.span) - Math.ceil(profile.start)),
        (_, i) => Math.ceil(profile.start) + i,
      )
      .filter(inside);
    const ps = pen.graph
      ? chamber.counterpoint.sieveNodes(Math.max(profile.start + profile.span, answer?.m || 0))
      : [];
    chamber.frameBody.linkGraph(
      n,
      pen.orbit ? clock.leg?.sites || chamber.counterpoint.walk(n) : [],
      ps,
      ints,
    );
    const node = (p) => chamber.spatial.sievePoint(p, ps, p === answer?.p ? reply : 0);
    const endNode = (m) => pen.loc(m, 1.045, -0.22);
    if (pen.graph) {
      if (profile.radial) pen.ring(0.55, -0.065, 0.58, 0.69);
      for (let x of ints)
        for (const p of chamber.counterpoint.edges(x, ps)) {
          const a = node(p),
            b = endNode(x);
          links.push([a, b, p]);
          if (!pressure.inspectWaves && !pen.solo) {
            const selected = x === (answer?.m ?? Math.round(crests.cursor));
            pen.path(chamber.frameBody.line(a, b, 1), selected ? 1.5 : 0.53, selected ? 0.95 : 0.37);
          }
        }
      // V(m) is filled, its complementary principal open D(m) is hollow.
      const open = new Set(chamber.affine.principalOpen(answer?.m ?? Math.round(crests.cursor), ps));
      for (const p of ps) pen.dot(node(p), open.has(p) ? 3.1 : 3.9, !open.has(p));
    }
    if (!pressure.inspectWaves && !pen.solo)
      for (let x of ints) {
        const block = pen.guide.block;
        const value = block?.scores[x - block.first];
        const measured = Number.isFinite(value);
        const prime = profile.elliptic ? crests.firstDivisor(x) === x : measured && value > 2 / 3;
        const a = pen.loc(x, 1.05, -0.23);
        if (!profile.elliptic && !measured) {
          pen.dot(a, 1.15, false);
          continue;
        }
        const height = profile.elliptic
          ? (prime ? -0.1 + crests.normalized(x) * 0.08 : -0.185)
          : -0.23 + 0.22 * value;
        const b = pen.loc(x, 1.05, height);
        temporal.tinted(temporal.scoreTime(x), () => {
          pen.path([a, b], prime ? 1.4 : 0.65);
          pen.dot(b, prime ? 3 : 1.15, prime);
        });
      }
    // Sample the logarithmic grid more densely at the low end.
    const detail = pressure.inspectWaves
      ? 8
      : (clock.running || chamber.controls.drag) && !pen.svg
        ? 360
        : 850;
    let xs = Array.from(
      new Set([
        ...ints,
        ...pen.seq(detail, (t) => profile.start + t * profile.span),
        ...pen.seq(detail, (t) => profile.start * ((profile.start + profile.span) / profile.start) ** t),
      ]),
    ).sort((a, b) => a - b);
    const raw = (x) => {
      if (profile.elliptic)
        return (
          crests.sample(profile.response, (Math.log(x) - profile.u0) / profile.du) *
          0.5 *
          crests.traceScale(x)
        );
      return crests.channel(x, true).re;
    };
    const heights = xs.map(raw),
      peak = Math.max(0.001, ...heights.map(Math.abs));
    const wave = (x, t, h = raw(x)) =>
      pen.loc(
        x,
        0.604 + 0.38 * t,
        -0.073 + 0.068 * t + ((0.32 * h) / peak) * (0.08 + 0.92 * Math.sin(pen.pi * t)),
      );
    const near = (x) => (profile.radial ? Math.cos(pen.angle(x) - azimuth) >= 0 : Math.cos(azimuth) >= 0);
    function curtain(front) {
      let runs = [],
        run;
      for (let i = 0; i < xs.length; i++) {
        if (near(xs[i]) === front) {
          if (!run) {
            run = [];
            runs.push(run);
            if (i) run.push(i - 1);
          }
          run.push(i);
        } else run = null;
      }
      for (let ids of runs) {
        const layers = (clock.running || chamber.controls.drag) && !pen.svg ? 12 : 20;
        for (let j = 0; j <= layers; j++) {
          const t = front ? j / layers : 1 - j / layers;
          let points = ids.map((i) => wave(xs[i], t, heights[i]));
          const floor = (i) => pen.loc(xs[i], 0.604 + 0.38 * t, -0.155);
          pen.path(
            [
              ...points,
              ...ids
                .slice()
                .reverse()
                .filter((_, i) => i % 7 === 0)
                .map(floor),
              floor(ids[0]),
            ],
            0.22,
            0.28,
            true,
          );
          if (j === layers || j % 3 === 0) {
            let i = 0;
            while (i < ids.length - 1) {
              const end = Math.min(i + 7, ids.length - 1);
              const x = xs[ids[Math.floor((i + end) / 2)]];
              temporal.tinted(temporal.scoreTime(x), () =>
                pen.path(points.slice(i, end + 1), j === layers ? 1.8 : 1, j === layers ? 1 : 0.86),
              );
              i = end;
            }
          } else pen.path(points, j % 5 === 0 ? 0.9 : 0.58, 0.77);
          if (j === layers && front)
            for (let m = 1; m < ids.length; m++) {
              let i = ids[m],
                x = xs[i];
              if (
                Math.floor(pen.project(floor(i))[0] / 3) === Math.floor(pen.project(floor(ids[m - 1]))[0] / 3)
              )
                continue;
              pen.path([floor(i), points[m]], 0.4, 0.52);
            }
          if (j === layers) pen.path(ids.filter((_, i) => i % 4 === 0).map(floor), 1.2);
        }
      }
      for (let x of ints)
        if (near(x) === front) {
          let p = wave(x, front ? 1 : 0);
          pen.path([p, pen.loc(x, front ? 0.984 : 0.604, -0.155)], 0.65);
        }
    }
    if (!pressure.inspectWaves && !pen.solo) {
      curtain(false);
      pen.path([at(0, -0.52), at(0, 1.065)], 1.1);
      for (let i = 0; i < profile.Z.length; i++) {
        const g = profile.Z[i];
        if (g > profile.shape.high && i % Math.ceil(profile.Z.length / 80)) continue;
        pen.path([at(-0.009, yOf(g)), at(0.009, yOf(g))], 0.6, g > profile.shape.high ? 0.46 : 1);
      }
    }
    const depth = (p) => p.x * Math.sin(azimuth) + p.z * Math.cos(azimuth);
    const { low, high, h1, h2, r1, r2 } = profile.shape;
    if (!profile.elliptic && chamber.score.automatic && pen.guide.locked) {
      const y = yOf(high);
      pen.path([at(-0.095, y), at(0.095, y)], 1.6);
    }
    const control = (r, h) => new THREE.Vector2(0.4 * r, yOf(low + (high - low) * h));
    const pts = [control(0, 0), control(r1, h1), control(r2, h2), control(0, 1)];
    const nr = clock.running && !pen.svg ? 30 : 48,
      ns = clock.running && !pen.svg ? 48 : 72;
    const curve = new THREE.CubicBezierCurve(...pts),
      rows = curve.getPoints(nr);
    const meshRows = curve.getPoints(80);
    chamber.skin.bind(meshRows);
    if (!pen.svg) chamber.acoustics.updateChamber(meshRows, axis, points, links);
    const tip3 = pen.loc(crests.cursor, 0.795, 0.44 + 0.055 * clock.motion.pulse);
    const drum3 = hit ? chamber.frameBody.bowed(site(hit.a), site(hit.b), 0, clock.ease(hit.u)) : null;
    const response3 = answer
      ? chamber.frameBody.bowed(node(answer.p), endNode(answer.m), 1, clock.ease(answer.u))
      : null;
    chamber.frameBody.listen();
    pressure.field3D.advance(meshRows, axis, tip3, drum3, response3);
    if (pressure.inspectWaves) {
      chamber.spatial.followSurface(axis, yOf);
      pen.ctx.globalAlpha = 1;
      pen.ctx.fillStyle = pen.bg;
      pen.ctx.fillRect(0, 0, pen.W, pen.D);
      pen.handles = [];
      pen.scale =
        pressure.lensZoom *
        Math.min(
          pen.W / (Math.max(...rows.map((q) => q.x)) * 2.58 + 0.04),
          pen.D /
            (Math.max(...rows.map((q) => q.y * Math.cos(elevation) + q.x * Math.sin(elevation))) -
              Math.min(...rows.map((q) => q.y * Math.cos(elevation) - q.x * Math.sin(elevation))) +
              0.21),
        );
      const mid = axis
        .clone()
        .add(new pen.V(0, (rows.at(-1).y + rows[0].y) / 2, 0))
        .project(pen.cam);
      pen.cx = pen.W / 2 - mid.x * pen.scale;
      const bounds = rows.flatMap((q) =>
        [-1, 1].map(
          (sign) =>
            pen
              .polar(azimuth, sign * q.x, q.y)
              .add(axis)
              .project(pen.cam).y,
        ),
      );
      pen.cy = pen.D / 2 + (Math.max(...bounds) + Math.min(...bounds)) * 0.5 * pen.scale;
      chamber.cutaway.pressureDrawing(curve, axis, azimuth);
      chamber.beats.render(curve, axis, true);
      chamber.anticipation.draw(curve, axis, true);
      if (chamber.synth.playing && !clock.running && !pen.svg) paint();
      return;
    }
    if (chamber.skin.enabled && chamber.acoustics.room && pressure.field3D.steps) {
      chamber.cutaway.pressureDrawing(curve, axis, azimuth);
    } else {
      const lathe = new THREE.LatheGeometry(rows, ns);
      const vert = (i, j) =>
        new pen.V().fromBufferAttribute(lathe.attributes.position, i * (nr + 1) + j).add(axis);
      let cells = [];
      for (let i = 0; i < ns; i++)
        for (let j = 0; j < nr; j++) {
          let a = vert(i, j),
            b = vert(i + 1, j),
            c = vert(i + 1, j + 1),
            d = vert(i, j + 1);
          cells.push({
            z: depth(a) + depth(c),
            pts: [a, b, c, d],
            i,
            j,
          });
        }
      cells.sort((a, b) => a.z - b.z);
      for (let cell of cells) {
        let { pts: p, i, j } = cell;
        pen.path(p, 0.39, 0.68, true);
        if (i % 4 === 0) pen.path([p[0], p[3]], 0.96);
        if (j % 6 === 0) pen.path([p[0], p[1]], 1.04);
      }
      lathe.dispose();
    }
    // Each sampled occurrence lies on its actual Bézier parallel. Angle
    // is the root phase, radius is the weight, and height is the ordinate.
    if (!profile.elliptic && !chamber.skin.enabled) {
      const stride = Math.max(1, Math.ceil(profile.active.length / 96));
      for (let j = 0; j < profile.active.length; j += stride) {
        const k = profile.active[j], g = profile.Z[k], y = yOf(g);
        const r = 0.4 * profile.weights[k], a = phase(g, crests.cursor);
        const point = pen.polar(a, r, y).add(axis);
        const front = Math.cos(a - azimuth) >= 0;
        pen.path([at(0, y), point], front ? 0.9 : 0.55, front ? 0.8 : 0.38, false, !front);
        pen.dot(point, front ? 2.6 : 1.8, front);
      }
      // One division per retained fractional bit on the upper grip.
      if (!pen.solo && pen.guide.locked) {
        const b = profile.shape.bits;
        for (let i = 0; i < b; i++) {
          const r = 0.105 + 0.012 * i;
          pen.path([at(r, yOf(high)), at(r, yOf(high) + 0.022)], 1);
        }
      }
    }
    // Trace the audible pitch bands along the lathe parallels.
    const bins = chamber.spatial.followSurface(axis, yOf);
    if (chamber.skin.enabled && clock.leg && clock.motion.bands) {
      for (const [b, [moment, total]] of bins) {
        const power = clock.motion.bands[b] * chamber.interplay.weights[b],
          lead = b === clock.motion.lead ? clock.motion.pulse : 0;
        if (power < 0.12 && !lead) continue;
        const g = moment / total,
          r = 0.4 * profile.widthAt(g);
        const arc = pen.seq(68, (t) =>
          pen
            .polar(
              azimuth + pen.pi * (t - 0.5),
              chamber.skin.radius(azimuth + pen.pi * (t - 0.5), r, yOf(g)),
              yOf(g),
            )
            .add(axis),
        );
        temporal.tinted(temporal.bandTime(b), () => pen.path(arc, 0.42 + power * 1.3 + lead * 1.4, 0.86));
        const source = chamber.spatial.surfacePoint(b, axis, r, yOf(g));
        if (Math.cos(chamber.spatial.bandPhase(b) - azimuth) > 0)
          pen.dot(source, 1.4 + power * 2.1, false);
        if (lead) temporal.tinted(-temporal.epoch(), () => pen.dot(arc[34], 2.3 + lead * 3, false));
      }
    }
    for (let s of [-1, 1])
      pen.path(
        rows.map((p) => at(s * chamber.skin.radius(azimuth + (s * pen.pi) / 2, p.x, p.y), p.y)),
        1.7,
      );
    if (pen.guide.required && profile.elliptic) {
      const y = yOf(pen.guide.required),
        r = 0.4 * profile.widthAt(pen.guide.required);
      pen.path([at(-r - 0.055, y), at(r + 0.055, y)], 1, 0.86, false, true);
      pen.dot(at(-r - 0.055, y), 4, false, 'guide');
    }
    if (!pen.solo) {
      curtain(true);
      for (let x of [profile.start, profile.start + profile.span]) {
        const edge = pen.seq(24, (t) => wave(x, t));
        pen.path([...edge, pen.loc(x, 0.984, -0.155), pen.loc(x, 0.604, -0.155)], 0.98);
        edge.forEach((p, i) => pen.path([p, pen.loc(x, 0.604 + (0.38 * i) / 24, -0.155)], 0.5, 0.74));
      }
      for (let i = 0; i < profile.Z.length; i++) {
        let g = profile.Z[i],
          r = chamber.skin.radius(azimuth - pen.pi / 2, 0.4 * profile.weights[i], yOf(profile.Z[i]));
        if (r > 0 && i % Math.max(1, Math.ceil(profile.active.length / 180)) === 0)
          pen.path(
            [at(-r - 0.012, yOf(g)), at(-r - (i % 5 ? 0.024 : 0.048), yOf(g))],
            i % 5 ? 0.56 : 1,
            0.93,
          );
      }
    }
    if (pen.solo) {
      if (pen.orbit)
        for (let j = 1; j < points.length; j++)
          pen.path(chamber.frameBody.line(points[j - 1], points[j], 0), 0.58, 0.45);
      if (pen.graph) for (const [a, b] of links) pen.path(chamber.frameBody.line(a, b, 1), 0.45, 0.24);
      pen.ring(1.05, -0.23, 1.1);
      pen.ring(1.065, -0.23, 0.5);
      if (pen.orbit) pen.ring(0.465, -0.17, 0.9);
    }
    if (chamber.skin.enabled) {
    chamber.exchange.render(meshRows, axis, azimuth, kick, reply);
    chamber.echoes.render();
    chamber.returns.drawReturns();
    chamber.beats.render(curve, axis);
    chamber.anticipation.draw(curve, axis);
    }
    if (hit) {
      temporal.tinted(temporal.eventTime(hit, clock.leg, temporal.epoch()), () =>
        chamber.counterpoint.traceEvent(site(hit.a), site(hit.b), hit),
      );
      if (hit.a === hit.b) pen.dot(site(hit.b), 6 + 7 * hit.level, false);
    }
    if (pen.graph && clock.leg)
      for (const edge of clock.leg.answers) {
        const answer = chamber.counterpoint.partState(
          [edge],
          (clock.leg.elapsed || 0) * clock.leg.duration,
          false,
        );
        if (!answer || !inside(answer.m) || !ps.includes(answer.p)) continue;
        const reply = answer.level;
        const a = chamber.spatial.sievePoint(answer.p, ps, reply),
          b = endNode(answer.m);
        temporal.tinted(temporal.eventTime(answer, clock.leg, temporal.epoch()), () =>
          chamber.counterpoint.traceEvent(a, b, answer),
        );
        pen.dot(b, 4.1 + reply * 2, false);
        pen.dot(b, 2);
      }
    if (clock.leg && inside(clock.leg.y)) {
      temporal.tinted(1 - temporal.epoch(), () =>
        pen.dot(pen.loc(clock.leg.y, 1.05, -0.18), 2.3 + 2.2 * Math.sin(pen.pi * temporal.epoch()), false),
      );
    }
    if (pen.solo) return;
    const grips = pts.map((p) => at(p.x, p.y));
    pen.path(grips, 1.25, 1, false, true);
    grips.forEach((p, i) => {
      pen.dot(p, 5.2, false, i);
      if (!i || i === 3) pen.dot(p, 2);
    });
    pen.dot(at(0, 1.065), 2.2);
    pen.dot(at(0, -0.52), 3, false);
    let gap = profile.clamp(pen.guide.delta / 2, profile.span * 0.009, profile.span * 0.22);
    for (let sign of [-1, 1]) {
      let x = profile.clamp(crests.cursor + sign * gap, profile.start, profile.start + profile.span);
      pen.path([pen.loc(x, 1.06, -0.2), pen.loc(x, 1.185, -0.2)], 1.5);
      pen.dot(pen.loc(x, 1.185, -0.2), 4, false, 'jaw');
    }
    pen.path(
      pen.seq(40, (t) =>
        pen.loc(
          profile.clamp(crests.cursor + (2 * t - 1) * gap, profile.start, profile.start + profile.span),
          1.15,
          -0.2,
        ),
      ),
      1.6,
    );
    const tip = pen.loc(crests.cursor, 0.795, 0.44 + 0.055 * clock.motion.pulse);
    pen.path(
      [pen.loc(crests.cursor, 0.795, -0.15), tip],
      2.2 + clock.motion.pulse + (chamber.affine.read(userBands.pressure) ?? 0),
    );
    pen.path([pen.loc(crests.cursor, 0.53, -0.15), pen.loc(crests.cursor, 1.22, -0.15)], 1.7);
    pen.dot(tip, 5.6 + 2 * clock.motion.pulse, false, 'top');
    pen.dot(tip, 2.5);
    pen.dot(pen.loc(crests.cursor, 1.22, -0.15), 6, false, 'cursor');
    const pair = {
      prev: chamber.score.neighbor(-1),
      next: chamber.score.neighbor(1),
    };
    for (let p of [pair.prev, pair.next])
      if (p && inside(p.x)) {
        let end = wave(p.x, 0.5);
        temporal.tinted(temporal.scoreTime(p.x), () => {
          pen.path([tip, end], 1.55);
          pen.dot(end, 3.6);
        });
      }
    if (pen.guide.visible && pen.guide.locked) {
      let p = pen.loc(pen.guide.predicted, 1.05, profile.elliptic ? -0.012 : -0.23 + 0.22 * pen.guide.block.scores[pen.guide.predicted - pen.guide.block.first]);
      temporal.tinted(temporal.scoreTime(pen.guide.predicted), () => {
        pen.dot(p, 5, false);
        if (chamber.resolutionStudy.inspectForecast(pen.guide) > 0) pen.dot(p, 2.4);
      });
    }
  }
  return {
    paint,
    refresh,
    draw,
    cancelPaint,
  };
}

export function createCutaway(chamber) {
  // A cutaway through the moving pressure field. Coherent bands are
  // resolved by the time-averaged squared pressure, travelling fronts
  // by signed instantaneous pressure.
  function pressureDrawing(curve, axis, azimuth) {
    const focus = chamber.pressure.inspectWaves;
    const rows = curve.getPoints(80);
    const h = rows.at(-1).y - rows[0].y;
    const point = (a, r, y) =>
      chamber.ink.polar(azimuth + a, chamber.skin.radius(azimuth + a, r, y), y).add(axis);
    // Paper silhouette, with the far half of the lathe visible inside.
    const widest = rows.reduce((a, b) => (a.x > b.x ? a : b));
    const disk = chamber.pressure.horizontal && focus;
    // Visible silhouette of the entire surface of revolution.
    const verts = rows
      .flatMap((p) => chamber.ink.seq(44, (t) => point(t * chamber.windowProfile.tau, p.x, p.y)))
      .map((p) => [...chamber.ink.project(p), p])
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    function hull(ps) {
      const H = [];
      for (const c of ps) {
        while (H.length > 1) {
          const a = H[H.length - 2],
            b = H.at(-1);
          if ((b[0] - a[0]) * (c[1] - a[1]) > (b[1] - a[1]) * (c[0] - a[0])) break;
          H.pop();
        }
        H.push(c);
      }
      return H.slice(0, -1).map((p) => p[2]);
    }
    const outline = [...hull(verts), ...hull(verts.reverse())];
    outline.push(outline[0]);
    chamber.ink.path(outline, 0.9, 1, true);
    for (let j = 1; j < 16; j++)
      chamber.ink.path(
        rows.map((p) => point(chamber.ink.pi / 2 + (chamber.ink.pi * j) / 16, p.x, p.y)),
        0.5,
        0.29,
      );
    for (let j = 4; j < 80; j += 4) {
      const q = rows[j];
      chamber.ink.path(
        chamber.ink.seq(44, (t) => point(chamber.ink.pi / 2 + chamber.ink.pi * t, q.x, q.y)),
        0.5,
        0.3,
      );
    }
    // Meridian section sampled in 3D with a signed relief.
    const nu = focus ? 88 : 48,
      nv = focus ? 64 : 32;
    const grid = chamber.ink.seq(nv, (v, j) => {
      const q = curve.getPoint(v);
      return chamber.ink.seq(nu, (u, i) => {
        if (disk) {
          const a = 2 * u - 1,
            b = 2 * v - 1;
          const x = widest.x * a * Math.sqrt(1 - b * b * 0.5),
            z = widest.x * b * Math.sqrt(1 - a * a * 0.5);
          const angle = azimuth + Math.atan2(x, z);
          const pos = chamber.ink
            .polar(
              angle,
              (chamber.skin.radius(angle, widest.x, widest.y) * Math.hypot(x, z)) / widest.x,
              widest.y,
            )
            .add(axis);
          const [p, e] = chamber.pressure.field3D.read(pos.x - axis.x, widest.y, pos.z - axis.z);
          pos.y += Math.min(0.095, h * 0.3) * p * Math.sqrt(Math.max(0, 1 - (x * x + z * z) / widest.x ** 2));
          return {
            p,
            e,
            pos,
          };
        }
        const r =
          (2 * u - 1) * chamber.skin.radius(azimuth + ((u < 0.5 ? -1 : 1) * chamber.ink.pi) / 2, q.x, q.y);
        const a = azimuth + chamber.ink.pi / 2;
        const [p, e] = chamber.pressure.field3D.read(Math.sin(a) * r, q.y, Math.cos(a) * r);
        const lift = Math.min(q.x * 0.33, h * 0.18) * Math.sin(chamber.ink.pi * u);
        const pos = chamber.ink
          .polar(a, r, q.y)
          .add(axis)
          .add(chamber.ink.polar(azimuth, lift * (p + 0.1), 0));
        return {
          p,
          e,
          pos,
        };
      });
    });
    if (disk)
      chamber.ink.path(
        chamber.ink.seq(144, (t) => point(t * chamber.windowProfile.tau, widest.x, widest.y)),
        1.36,
        1,
        true,
      );
    else
      chamber.ink.path(
        [
          ...rows.map((p) => point(-chamber.ink.pi / 2, p.x, p.y)),
          ...rows
            .slice()
            .reverse()
            .map((p) => point(chamber.ink.pi / 2, p.x, p.y)),
        ],
        1.08,
        1,
        true,
      );
    const dense = focus ? 1.36 : 1;
    function strand(a, b, index, major) {
      const strength = (a.e + b.e) / 2,
        amp = Math.abs(a.p + b.p) * 0.5;
      const density =
        index % 4 === 0
          ? 1
          : index % 2 === 0
            ? chamber.windowProfile.clamp((strength - 0.15) * 3, 0, 1)
            : chamber.windowProfile.clamp((strength - 0.52) * 3, 0, 1);
      if (density < 0.035) return;
      const weight = (major ? 0.44 : 0.32) + amp * amp * (major ? 1.55 : 0.69) + 0.24 * strength;
      chamber.ink.path([a.pos, b.pos], dense * weight, density * (0.39 + 0.54 * strength));
    }
    for (let j = 1; j < nv; j++) for (let i = 1; i <= nu; i++) strand(grid[j][i - 1], grid[j][i], j, true);
    for (let i = 1; i < nu; i++) for (let j = 1; j <= nv; j++) strand(grid[j - 1][i], grid[j][i], i, false);
    // Marching squares on signed pressure. Negative fronts use lighter ink.
    const levels = focus ? [-0.8, -0.55, -0.3, -0.12, 0.12, 0.3, 0.55, 0.8] : [-0.68, -0.32, 0.2, 0.52, 0.82];
    for (let j = 0; j < nv; j++)
      for (let i = 0; i < nu; i++) {
        const a = grid[j][i],
          b = grid[j][i + 1],
          c = grid[j + 1][i + 1],
          d = grid[j + 1][i];
        const lo = Math.min(a.p, b.p, c.p, d.p),
          hi = Math.max(a.p, b.p, c.p, d.p);
        for (const l of levels) {
          if (l < lo || l >= hi) continue;
          const cuts = [];
          function cross(x, y) {
            if (x.p > l !== y.p > l) cuts.push(x.pos.clone().lerp(y.pos, (l - x.p) / (y.p - x.p)));
          }
          cross(a, b);
          cross(b, c);
          cross(c, d);
          cross(d, a);
          if (cuts.length === 4 && (a.p + b.p + c.p + d.p) * 0.25 > l === a.p > l) cuts.push(cuts.shift());
          for (let k = 0; k < cuts.length; k += 2)
            chamber.ink.path([cuts[k], cuts[k + 1]], dense * (0.7 + Math.abs(l) * 2.28), l > 0 ? 1 : 0.76);
        }
      }
    // Thin parallels on the near shell respond to the surrounding field.
    for (let j = 4; j < 80; j += 4) {
      const q = rows[j];
      if (disk && q.y > widest.y) continue;
      const arc = chamber.ink.seq(54, (u) => {
        const a = chamber.ink.pi * (u - 0.5),
          v = chamber.ink.polar(azimuth + a, chamber.skin.radius(azimuth + a, q.x, q.y) * 0.975, q.y);
        const [p, e] = chamber.pressure.field3D.read(v.x, v.y, v.z);
        return {
          pos: point(a, q.x, q.y),
          p,
          e,
        };
      });
      for (let i = 1; i < arc.length; i++) {
        const { p, e } = arc[i];
        chamber.ink.path([arc[i - 1].pos, arc[i].pos], 0.28 + 1.36 * p * p, 0.18 + 0.59 * e);
      }
    }
    chamber.ink.path(outline, 1.65);
  }
  return {
    pressureDrawing,
  };
}

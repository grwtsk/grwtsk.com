import * as THREE from 'three';
export function createInk(chamber) {
  const session = {};
  session.W = 0;
  session.D = 0;
  session.dpr = 1;
  session.solo = false;
  const ctx = chamber.field.getContext('2d', {
      alpha: false,
    }),
    cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 30),
    V = THREE.Vector3,
    pi = Math.PI;
  session.svg = null;
  // Keep manual inversion until the next display preference change.
  const display = window.matchMedia('(prefers-color-scheme: dark)');
  session.dark = display.matches;
  display.addEventListener(
    'change',
    ({ matches }) => {
      session.dark = matches;
      chamber.view.paint();
    },
    { signal: chamber.lifetime },
  );
  session.ink = undefined;
  session.bg = undefined;
  session.yaw = -1.73;
  session.tilt = 0.64;
  session.zoom = 1;
  session.scale = undefined;
  session.cx = undefined;
  session.cy = undefined;
  session.handles = [];
  session.graph = true;
  session.orbit = true;
  session.mod = 3;
  session.guide = undefined;
  session.dirty = false;
  const seq = (n, f) =>
    Array.from(
      {
        length: n + 1,
      },
      (_, i) => f(i / n, i),
    );
  const polar = (a, r, y) => new V(r * Math.sin(a), y, r * Math.cos(a));
  const angle = (x) => 0.12 + (5.99 * (x - chamber.windowProfile.start)) / chamber.windowProfile.span;
  const loc = (x, r, y) => chamber.spatial.sceneLoc(x, r, y, chamber.windowProfile.start);
  function project(p) {
    let q = p.clone().project(cam);
    return [session.cx + session.scale * q.x, session.cy - session.scale * q.y];
  }
  function path(points, w = 0.7, alpha = 1, fill = false, dash = false) {
    if (!points.length) return;
    ctx.beginPath();
    let poly = '';
    for (const p of points) {
      const [x, y] = project(p);
      ctx.lineTo(x, y);
      if (session.svg) poly += x.toFixed(2) + ',' + y.toFixed(2) + ' ';
    }
    if (session.svg)
      session.svg.push(
        '<' +
          (fill ? 'polygon' : 'polyline') +
          ' points="' +
          poly +
          '" fill="' +
          (fill ? session.bg : 'none') +
          '" stroke="' +
          session.ink +
          '" stroke-width="' +
          w +
          '" stroke-opacity="' +
          alpha +
          '" ' +
          (dash ? 'stroke-dasharray="4 5"' : '') +
          '/>',
      );
    if (fill) {
      ctx.closePath();
      ctx.globalAlpha = 1;
      ctx.fillStyle = session.bg;
      ctx.fill();
    }
    ctx.globalAlpha = alpha;
    ctx.lineWidth = w;
    ctx.strokeStyle = session.ink;
    if (dash) ctx.setLineDash([4, 5]);
    ctx.stroke();
    if (dash) ctx.setLineDash([]);
  }
  function dot(p, r, solid = true, key) {
    const [x, y] = project(p);
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, chamber.windowProfile.tau);
    ctx.fillStyle = solid ? session.ink : session.bg;
    ctx.fill();
    if (!solid) {
      ctx.lineWidth = 1.35;
      ctx.strokeStyle = session.ink;
      ctx.stroke();
    }
    if (session.svg)
      session.svg.push(
        '<circle cx="' +
          x +
          '" cy="' +
          y +
          '" r="' +
          r +
          '" fill="' +
          (solid ? session.ink : session.bg) +
          '" stroke="' +
          session.ink +
          '" stroke-width="' +
          (solid ? 0 : 1.35) +
          '"/>',
      );
    if (key != null)
      session.handles.push({
        x,
        y,
        key,
      });
  }
  function rimPoint(a, r, y) {
    return chamber.frameBody.hoop(r >= 1 ? 2 : r >= 0.49 ? 1 : 0, a, r, y);
  }
  function ring(r, y, w = 0.7, a = 1) {
    path(
      seq(240, (t) => rimPoint(t * chamber.windowProfile.tau, r, y)),
      w,
      a,
    );
  }
  return Object.assign(session, {
    pi,
    angle,
    polar,
    path,
    seq,
    rimPoint,
    V,
    loc,
    cam,
    dot,
    project,
    ctx,
    ring,
  });
}

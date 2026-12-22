import { archiveByteLimit } from './memory/archive.js';
import { userBands } from '../domain/affine.js';
export function createControls(chamber) {
  const inputs = chamber.affine;
  function point(e, bounds) {
    inputs.user(userBands.pressure, e.pressure);
    return [
      inputs.user(userBands.x, e.clientX - bounds.left),
      inputs.user(userBands.y, e.clientY - bounds.top),
    ];
  }
  function releasePointer() {
    for (const band of [userBands.x, userBands.y, userBands.pressure]) inputs.user(band, null);
  }
  const session = {};
  session.drag = undefined;
  function hit(x, y) {
    return chamber.ink.handles
      .slice()
      .reverse()
      .find((h) => Math.hypot(h.x - x, h.y - y) < 13)?.key;
  }
  function nearest(x, y, get, m = 600) {
    let best = Infinity,
      result;
    for (let i = 0; i <= m; i++) {
      let [a, b] = chamber.ink.project(get(i / m)),
        d = (x - a) ** 2 + (y - b) ** 2;
      if (d < best) {
        best = d;
        result = i / m;
      }
    }
    return [result, Math.sqrt(best)];
  }
  function track(x, y) {
    return nearest(
      x,
      y,
      (t) => chamber.ink.loc(chamber.windowProfile.start + t * chamber.windowProfile.span, 1.105, -0.23),
      Math.max(600, Math.ceil(chamber.windowProfile.span * 4)),
    );
  }
  chamber.field.onpointerdown = (e) => {
    const bounds = chamber.field.getBoundingClientRect();
    let x = e.clientX - bounds.left,
      y = e.clientY - bounds.top,
      k = hit(x, y);
    if (k === 'guide') {
      chamber.windowProfile.shape.high = chamber.ink.guide.required;
      chamber.view.refresh();
      return;
    }
    if (!chamber.pressure.inspectWaves && !chamber.ink.solo && k == null && track(x, y)[1] < 13) k = 'track';
    if (k != null && (chamber.time.leg || chamber.time.running)) {
      const anchor = chamber.time.leg?.x ?? chamber.crests.cursor;
      chamber.transport.pause(true);
      if (k === 'base') chamber.crests.cursor = anchor;
      chamber.crests.stepped = false;
      chamber.view.refresh();
    }
    if (!chamber.synth.chosen && (k === 'cursor' || k === 'track' || k === 'top')) chamber.synth.sound(true);
    chamber.field.setPointerCapture(e.pointerId);
    [x, y] = point(e, bounds);
    session.drag = {
      top: k === 'top',
      k: k === 'top' ? 'cursor' : k,
      x,
      y,
      yaw: chamber.ink.yaw,
      tilt: chamber.ink.tilt,
      shape: {
        ...chamber.windowProfile.shape,
      },
      cursor: chamber.crests.cursor,
      id: e.pointerId,
    };
    chamber.field.style.cursor = 'grabbing';
    if (k === 'track') chamber.field.onpointermove(e);
  };
  chamber.field.onpointermove = (e) => {
    const bounds = chamber.field.getBoundingClientRect();
    let x = e.clientX - bounds.left,
      y = e.clientY - bounds.top;
    if (!session.drag) {
      chamber.field.style.cursor =
        hit(x, y) != null || (!chamber.pressure.inspectWaves && !chamber.ink.solo && track(x, y)[1] < 10)
          ? 'pointer'
          : 'grab';
      return;
    }
    if (e.pointerId !== session.drag.id) return;
    [x, y] = point(e, bounds);
    let { k, shape: s } = session.drag,
      dx = (x - session.drag.x) / chamber.ink.scale,
      dy = (session.drag.y - y) / chamber.ink.scale / Math.cos(chamber.ink.tilt);
    if (k == null) {
      chamber.ink.yaw = session.drag.yaw - dx * 1.6;
      chamber.ink.tilt = chamber.windowProfile.clamp(
        session.drag.tilt + (y - session.drag.y) / chamber.ink.scale,
        0.08,
        1.49,
      );
      chamber.view.paint();
      return;
    }
    if (k === 'base') {
      let n = chamber.windowProfile.clamp(Math.round(chamber.crests.cursor), 2, chamber.score.xmax);
      chamber.ink.mod =
        Math.round(
          n *
            nearest(
              x,
              y,
              (t) => chamber.frameBody.hoop(0, chamber.windowProfile.tau * t, 0.465, -0.17),
              n,
            )[0],
        ) % n;
      chamber.view.paint();
      return;
    }
    if (k === 'track' || k === 'cursor') {
      chamber.crests.cursor =
        k === 'track'
          ? chamber.windowProfile.start + chamber.windowProfile.span * track(x, y)[0]
          : chamber.windowProfile.start +
            chamber.windowProfile.span *
              nearest(
                x,
                y,
                (t) =>
                  chamber.ink.loc(
                    chamber.windowProfile.start + t * chamber.windowProfile.span,
                    session.drag.top ? 0.795 : 1.22,
                    session.drag.top ? 0.44 : -0.15,
                  ),
                Math.max(1200, Math.ceil(chamber.windowProfile.span * 4)),
              )[0];
      chamber.crests.cursor = chamber.windowProfile.clamp(chamber.crests.cursor, 2, chamber.score.xmax);
      chamber.crests.stepped = false;
      chamber.score.automatic = true;
      chamber.view.refresh();
      return;
    }
    chamber.score.automatic = false;
    chamber.windowProfile.shape.bits = 19;
    const ceiling = chamber.windowProfile.elliptic ? 330 : chamber.windowProfile.H;
    if (k === 'jaw') {
      let gap = Math.abs(
        chamber.windowProfile.start +
          chamber.windowProfile.span *
            nearest(x, y, (t) =>
              chamber.ink.loc(chamber.windowProfile.start + t * chamber.windowProfile.span, 1.185, -0.2),
            )[0] -
          chamber.crests.cursor,
      );
      chamber.windowProfile.shape.high = chamber.windowProfile.clamp(
        (chamber.ink.pi * chamber.crests.cursor) / Math.max(0.00001, gap),
        chamber.windowProfile.shape.low + 3,
        ceiling,
      );
    }
    if (k === 0)
      chamber.windowProfile.shape.low = chamber.windowProfile.clamp(
        s.low + (dy * ceiling) / 0.92,
        0,
        s.high - 3,
      );
    if (k === 3) {
      const f = 0.23 + 0.77 * Math.pow(s.high / chamber.windowProfile.H, 0.72) + dy / 0.92;
      chamber.windowProfile.shape.high = chamber.windowProfile.clamp(
        chamber.windowProfile.elliptic
          ? s.high + (dy * 330) / 0.92
          : chamber.windowProfile.H * Math.pow(Math.max(0, (f - 0.23) / 0.77), 1 / 0.72),
        s.low + 3,
        ceiling,
      );
    }
    if (k === 1 || k === 2) {
      chamber.windowProfile.shape['r' + k] = chamber.windowProfile.clamp(s['r' + k] + dx / 0.4, 0.02, 1.32);
      chamber.windowProfile.shape['h' + k] = chamber.windowProfile.clamp(
        s['h' + k] +
          (dy * s.high) /
            0.92 /
            (s.high - s.low) /
            (chamber.windowProfile.elliptic
              ? s.high / 330
              : 0.23 + 0.77 * Math.pow(s.high / chamber.windowProfile.H, 0.72)),
        k === 1 ? 0 : s.h1,
        k === 1 ? s.h2 : 1,
      );
    }
    chamber.view.refresh();
  };
  function reveal() {
    if (
      chamber.score.automatic &&
      !chamber.windowProfile.elliptic &&
      chamber.ink.guide.locked &&
      !chamber.ink.guide.visible
    ) {
      chamber.windowProfile.span = Math.max(
        chamber.windowProfile.span,
        chamber.ink.guide.target - chamber.crests.cursor + 2,
      );
      chamber.windowProfile.start = chamber.windowProfile.clamp(
        chamber.ink.guide.target - chamber.windowProfile.span * 0.85,
        2,
        chamber.score.limit - chamber.windowProfile.span,
      );
      chamber.windowProfile.start = Math.min(chamber.windowProfile.start, chamber.crests.cursor);
      chamber.view.refresh();
    }
  }
  chamber.field.onlostpointercapture = (e) => {
    if (e.pointerId !== session.drag?.id) return;
    releasePointer();
    const moved = session.drag?.k === 'cursor' || session.drag?.k === 'track';
    session.drag = null;
    if (moved && !chamber.time.running) reveal();
    chamber.view.paint();
    chamber.field.style.cursor = 'grab';
  };
  chamber.field.onwheel = (e) => {
    e.preventDefault();
    if (chamber.pressure.inspectWaves)
      chamber.pressure.lensZoom = chamber.windowProfile.clamp(
        chamber.pressure.lensZoom * Math.exp(-0.001 * e.deltaY),
        0.4,
        4,
      );
    else
      chamber.ink.zoom = chamber.windowProfile.clamp(chamber.ink.zoom * Math.exp(-0.001 * e.deltaY), 0.35, 5);
    chamber.view.paint();
  };
  function view(w) {
    chamber.windowProfile.span = chamber.windowProfile.clamp(w, 3, 300);
    chamber.windowProfile.start = chamber.windowProfile.clamp(
      chamber.crests.cursor - chamber.windowProfile.span / 2,
      2,
      chamber.score.xmax - chamber.windowProfile.span,
    );
  }
  function keyboard(e) {
    if (
      e.defaultPrevented ||
      e.target?.closest?.('input,select,textarea') ||
      (e.key === ' ' && e.target?.closest?.('button'))
    )
      return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    let k = e.key.toLowerCase();
    if (k === 'k') {
      if (!e.repeat) chamber.echoes.snapshot();
      return;
    }
    if (k === 't') {
      if (!e.repeat) {
        chamber.ink.solo = !chamber.ink.solo;
        chamber.pressure.inspectWaves = false;
        if (!chamber.windowProfile.radial) {
          chamber.windowProfile.radial = true;
          chamber.spatial.resetRoutes(true);
        }
        chamber.view.paint();
      }
      return;
    }
    if (k === 'x') {
      if (!e.repeat) {
        chamber.pressure.horizontal = !chamber.pressure.horizontal;
        chamber.pressure.inspectWaves = true;
        chamber.view.paint();
      }
      return;
    }
    if (k === 'b') {
      if (!e.repeat) { chamber.skin.toggle(); chamber.view.paint(); }
      return;
    }
    if (k === 'w') {
      if (!e.repeat) {
        chamber.pressure.inspectWaves = !chamber.pressure.inspectWaves;
        chamber.ink.solo = false;
        chamber.view.paint();
      }
      return;
    }
    if (k === 'c') {
      if (!e.repeat) chamber.acoustics.chamberSwitch();
      return;
    }
    if (k === ' ') {
      e.preventDefault();
      if (!e.repeat) chamber.transport.toggle();
      return;
    }
    if (k === 'm') {
      if (!e.repeat) {
        chamber.time.muted = !chamber.time.muted;
        if (chamber.synth.output)
          chamber.synth.output.gain.setTargetAtTime(
            !chamber.time.muted && chamber.synth.playing ? 0.085 : 0,
            chamber.synth.audio.currentTime,
            0.018,
          );
        chamber.view.paint();
      }
      return;
    }
    if (k === '[' || k === ']') {
      chamber.time.period = chamber.windowProfile.clamp(
        chamber.time.period * (k === '[' ? 1.15 : 1 / 1.15),
        110,
        360,
      );
      return;
    }
    if ((chamber.time.leg || chamber.time.running) && ['d', 'l', 'r', 'a', 's'].includes(k)) {
      if (k === 'd' || k === 'l') chamber.ink.dark = !chamber.ink.dark;
      if (k === 'r') {
        chamber.ink.solo = false;
        chamber.windowProfile.radial = !chamber.windowProfile.radial;
        chamber.spatial.resetRoutes(true);
      }
      if (k === 'a') chamber.ink.orbit = !chamber.ink.orbit;
      if (k === 's') chamber.ink.graph = !chamber.ink.graph;
      chamber.counterpoint.mixParts();
      chamber.view.paint();
      return;
    }
    if (
      (chamber.time.leg || chamber.time.running) &&
      (k.startsWith('arrow') || ['0', 'home', 'end', 'f', 'e', '+', '-', '='].includes(k))
    ) {
      chamber.transport.pause(true);
      chamber.crests.stepped = false;
      chamber.view.refresh();
    }
    if (k === 'end' || k === 'f') {
      e.preventDefault();
      chamber.score.automatic = true;
      chamber.crests.stepped = false;
      if (k === 'end') {
        chamber.crests.cursor = chamber.score.xmax;
        view(58);
      } else {
        view(300);
      }
      chamber.view.refresh();
      reveal();
      return;
    }
    if (k === 'p') {
      chamber.ink.svg = [];
      chamber.view.draw();
      let data =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' +
        chamber.ink.W +
        ' ' +
        chamber.ink.D +
        '" width="' +
        chamber.ink.W +
        '" height="' +
        chamber.ink.D +
        '"><rect width="100%" height="100%" fill="' +
        chamber.ink.bg +
        '"/><g stroke="' +
        chamber.ink.ink +
        '" stroke-linecap="round" stroke-linejoin="round">' +
        chamber.ink.svg.join('') +
        '</g></svg>';
      chamber.ink.svg = null;
      let link = document.createElement('a');
      link.download = 'Prime-Cursor.svg';
      link.href = URL.createObjectURL(
        new Blob([data], {
          type: 'image/svg+xml',
        }),
      );
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 3000);
      return;
    }
    if (k.startsWith('arrow')) {
      e.preventDefault();
      let d = k === 'arrowleft' || k === 'arrowdown' ? -1 : 1;
      if (!e.shiftKey && !chamber.windowProfile.elliptic && chamber.score.automatic) {
        chamber.score.step(d);
        return;
      }
      let p = chamber.score.neighbor(d);
      chamber.score.automatic = true;
      if (e.shiftKey) {
        chamber.crests.cursor = chamber.windowProfile.clamp(
          Math.round(chamber.crests.cursor) + d,
          2,
          chamber.score.xmax,
        );
        chamber.crests.stepped = false;
      } else if (p && p.x <= chamber.score.xmax) {
        chamber.crests.cursor = p.x;
        chamber.crests.stepped = true;
      }
      if (
        chamber.crests.cursor < chamber.windowProfile.start ||
        chamber.crests.cursor > chamber.windowProfile.start + chamber.windowProfile.span
      )
        view(chamber.windowProfile.span);
    } else if (k === 's') chamber.ink.graph = !chamber.ink.graph;
    else if (k === 'a') chamber.ink.orbit = !chamber.ink.orbit;
    else if (k === 'e') {
      if (chamber.windowProfile.elliptic) {
        chamber.score.eShape = chamber.windowProfile.shape;
        chamber.windowProfile.shape = chamber.score.zShape;
      } else {
        chamber.score.zShape = chamber.windowProfile.shape;
        chamber.windowProfile.shape = chamber.score.eShape;
      }
      chamber.windowProfile.bindBank(!chamber.windowProfile.elliptic);
      chamber.score.automatic = true;
    } else if (k === 'r') {
      chamber.ink.solo = false;
      chamber.windowProfile.radial = !chamber.windowProfile.radial;
      chamber.spatial.resetRoutes(true);
    } else if (k === 'd' || k === 'l') chamber.ink.dark = !chamber.ink.dark;
    else if (k === '+' || k === '=') view(chamber.windowProfile.span * 0.8);
    else if (k === '-') view(chamber.windowProfile.span * 1.25);
    else if (k === 'home' || k === '0') {
      chamber.ink.solo = false;
      chamber.pressure.inspectWaves = false;
      chamber.pressure.lensZoom = 1;
      chamber.score.automatic = true;
      chamber.windowProfile.shape = chamber.windowProfile.init();
      chamber.score.eShape = {
        ...chamber.windowProfile.init(),
        high: 330,
      };
      chamber.ink.mod = 3;
      chamber.crests.cursor = 2;
      inputs.user(userBands.seek, null);
      chamber.crests.stepped = false;
      chamber.windowProfile.start = 2;
      chamber.windowProfile.span = 58;
      chamber.ink.zoom = 1;
      chamber.ink.tilt = 0.64;
      chamber.ink.yaw = -1.73;
      chamber.windowProfile.radial = true;
      chamber.ink.graph = true;
      chamber.ink.orbit = true;
      chamber.windowProfile.bindBank(false);
    } else return;
    chamber.view.refresh();
    if (k.startsWith('arrow')) reveal();
  }
  chamber.field.ondblclick = () => {
    chamber.ink.dark = !chamber.ink.dark;
    chamber.view.paint();
  };
  chamber.field.ondragover = (e) => e.preventDefault();
  chamber.field.ondrop = async (e) => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file && file.size <= archiveByteLimit) chamber.echoes.open(await file.text());
  };
  function seek(x) {
    if (!Number.isFinite(x)) return;
    const resume = chamber.time.running;
    if (chamber.time.leg || chamber.time.running) chamber.transport.pause(true);
    if (chamber.windowProfile.elliptic) {
      chamber.score.eShape = chamber.windowProfile.shape;
      chamber.windowProfile.shape = chamber.score.zShape;
      chamber.windowProfile.bindBank(false);
    }
    chamber.score.automatic = true;
    chamber.crests.stepped = false;
    chamber.crests.cursor = inputs.user(
      userBands.seek,
      chamber.windowProfile.clamp(Math.round(x), 2, chamber.score.finishAt),
    );
    chamber.windowProfile.start = chamber.windowProfile.clamp(
      chamber.crests.cursor - chamber.windowProfile.span * 0.28,
      2,
      chamber.score.limit - chamber.windowProfile.span,
    );
    chamber.view.refresh();
    if (resume && chamber.crests.cursor < chamber.score.finishAt) chamber.transport.toggle();
  }
  function command(key) {
    keyboard({
      key,
      preventDefault() {},
    });
  }
  window.addEventListener('keydown', keyboard, {
    signal: chamber.lifetime,
  });
  window.addEventListener('resize', chamber.view.paint, {
    signal: chamber.lifetime,
  });
  const observer = new ResizeObserver(chamber.view.paint);
  observer.observe(chamber.field);
  function silence() {
    if (chamber.time.running) chamber.transport.pause();
    else if (chamber.synth.playing) chamber.synth.sound(false);
  }
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) silence();
    },
    {
      signal: chamber.lifetime,
    },
  );
  window.addEventListener('pagehide', silence, {
    signal: chamber.lifetime,
  });
  function destroy() {
    observer.disconnect();
    if (chamber.time.running) chamber.transport.pause(true);
    chamber.view.cancelPaint();
    clearTimeout(chamber.synth.stopTimer);
    chamber.score.dispose();
    if (chamber.synth.audio && chamber.synth.audio.state !== 'closed')
      chamber.synth.audio.close().catch(() => {});
    chamber.field.onpointerdown =
      chamber.field.onpointermove =
      chamber.field.onlostpointercapture =
      chamber.field.onwheel =
      chamber.field.ondblclick =
      chamber.field.ondragover =
      chamber.field.ondrop =
        null;
  }
  chamber.echoes.open();
  chamber.crests.cursor = 2;
  chamber.view.refresh();
  return Object.assign(session, {
    command,
    seek,
    destroy,
  });
}

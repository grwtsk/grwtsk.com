export function createSkin(chamber) {
  // Elastic skin over the spectral cubic. Periodic cubic splines in
  // longitude and clamped cubic interpolation along the height.

  const rings = 11,
    around = 20,
    N = rings * around,
    K = 96;
  const u = new Float64Array(N + 1),
    v = u.slice(),
    force = u.slice(),
    next = u.slice();
  const cache = new Float32Array(65 * K);
  let bottom = 0,
    height = 1,
    last = null,
    enabled = false,
    oldRows = null;
  function cubicMix(a, b, c, d, t) {
    const t2 = t * t,
      t3 = t2 * t;
    return ((1 - t) ** 3 * a + (4 - 6 * t2 + 3 * t3) * b + (1 + 3 * t + 3 * t2 - 3 * t3) * c + t3 * d) / 6;
  }
  function refreshGrid() {
    const line = new Float64Array(around);
    for (let j = 0; j <= 64; j++) {
      const h = (j * (rings - 1)) / 64,
        i = Math.floor(h);
      for (let k = 0; k < around; k++) {
        const get = (r) => u[chamber.windowProfile.clamp(r, 0, rings - 1) * around + k];
        line[k] = cubicMix(get(i - 1), get(i), get(i + 1), get(i + 2), h - i);
      }
      for (let k = 0; k < K; k++) {
        const z = (k * around) / K,
          l = Math.floor(z);
        cache[j * K + k] = cubicMix(
          line[(l + around - 1) % around],
          line[l],
          line[(l + 1) % around],
          line[(l + 2) % around],
          z - l,
        );
      }
    }
  }
  function radius(a, r, y) {
    if (!enabled) return r;
    const z = chamber.windowProfile.clamp((y - bottom) / height, 0, 1) * 64,
      j = Math.min(63, z | 0),
      f = z - j;
    const b = ((((a / chamber.windowProfile.tau) % 1) + 1) % 1) * K,
      k = Math.min(K - 1, b | 0),
      q = b - k;
    const i = j * K + k,
      l = j * K + ((k + 1) % K);
    const displacement =
      0.105 *
        chamber.foresight.paths[0].shape *
        (1 + 0.4 * Math.cos(2 * a)) *
        Math.sin((chamber.ink.pi * z) / 64) +
      0.25 * chamber.archive.fieldAt(0, a) * Math.sin((chamber.ink.pi * z) / 64) +
      chamber.time.blend(
        chamber.time.blend(cache[i], cache[l], q),
        chamber.time.blend(cache[i + K], cache[l + K], q),
        f,
      );
    // Keep the wall inside the finite difference grid.
    const margin = Math.max(0, 0.397 - r);
    return r + chamber.windowProfile.clamp(r * displacement, -0.24 * r, margin);
  }
  function step() {
    if (chamber.ink.svg || !chamber.synth.playing || !chamber.synth.audio) return;
    const now = chamber.synth.audio.currentTime,
      dt = last === null ? 0 : chamber.windowProfile.clamp(now - last, 0, 0.085);
    last = now;
    if (!oldRows || !dt) return;
    const live = enabled && chamber.acoustics.roomOn && chamber.pressure.field3D.steps > 0;
    let caps = 0;
    for (let j = 0; j < rings; j++) {
      const y = bottom + (height * (j + 0.5)) / rings;
      let i = 1;
      while (i < oldRows.length - 1 && oldRows[i].y < y) i++;
      const a = oldRows[i - 1],
        b = oldRows[i];
      const x = chamber.time.blend(a.x, b.x, (y - a.y) / Math.max(1e-8, b.y - a.y));
      for (let k = 0; k < around; k++) {
        const theta = (chamber.windowProfile.tau * k) / around,
          r = radius(theta, x, y) * 0.92;
        const [p, e] = live
          ? chamber.pressure.field3D.read(r * Math.sin(theta), y, r * Math.cos(theta), true)
          : [0, 0];
        // Signed pressure and a slower mean-square radiation load.
        const load = Math.tanh(3.2 * p + 0.46 * Math.tanh(3 * e));
        force[j * around + k] =
          0.224 * load +
          (live
            ? (0.145 * chamber.beats.field(0, theta + (1.6 * j) / rings) +
                0.098 * chamber.anticipation.field(0, theta + (1.6 * j) / rings)) *
              Math.sin((chamber.ink.pi * (j + 0.5)) / rings)
            : 0);
        if (j === 0 || j === rings - 1) caps += load;
      }
    }
    force[N] = (0.115 * caps) / (2 * around);
    // Damped membrane with neighbour tension, integrated in short steps.
    const steps = Math.ceil(dt * 180),
      h = dt / steps;
    for (let n = 0; n < steps; n++) {
      for (let i = 0; i < N; i++) {
        const k = i % around;
        const lap =
          u[k ? i - 1 : i + around - 1] +
          u[k === around - 1 ? i - around + 1 : i + 1] +
          u[i >= around ? i - around : i] +
          u[i < N - around ? i + around : i] -
          4 * u[i];
        next[i] =
          v[i] +
          h *
            (510 *
              (1 + 0.22 * chamber.archive.fieldAt(0, (chamber.windowProfile.tau * k) / around)) *
              (force[i] - u[i]) +
              210 * lap -
              29 * v[i]);
      }
      next[N] = v[N] + h * (390 * (force[N] - u[N]) - 29 * v[N]);
      for (let i = 0; i <= N; i++) {
        v[i] = next[i];
        const bound = i === N ? 0.115 : 0.24;
        u[i] = chamber.windowProfile.clamp(u[i] + h * v[i], -bound, bound);
        if (Math.abs(u[i]) >= bound) v[i] = 0;
      }
    }
    refreshGrid();
  }
  function bind(rows) {
    bottom = rows[0].y;
    height = Math.max(0.00001, rows.at(-1).y - bottom);
    oldRows = rows;
  }
  // Integrate actual wall triangles and signed tetrahedral volumes.
  function measure(rows, axis) {
    const sides = 40;
    let area = 0,
      volume = 0,
      arc = 0,
      diam = 0,
      anchor = new chamber.ink.V(),
      big = 0,
      prev;
    const one = new chamber.ink.V(),
      two = new chamber.ink.V(),
      normal = new chamber.ink.V();
    function face(a, b, c) {
      normal.crossVectors(one.subVectors(b, a), two.subVectors(c, a));
      area += normal.length() * 0.5;
      volume += normal.dot(a) / 6;
    }
    for (const q of rows) {
      const ring = Array.from(
        {
          length: sides,
        },
        (_, i) => {
          const a = (chamber.windowProfile.tau * i) / sides,
            r = radius(a, q.x, q.y);
          const pt = chamber.ink.polar(a, r, q.y - bottom);
          if (i === sides / 4 && r > big) {
            big = r;
            anchor = pt.clone();
            anchor.y += bottom;
          }
          return pt;
        },
      );
      if (prev)
        for (let i = 0; i < sides; i++) {
          const k = (i + 1) % sides;
          face(prev[i], prev[k], ring[i]);
          face(ring[i], prev[k], ring[k]);
          arc += prev[i].distanceTo(ring[i]) / sides;
          if (i < sides / 2) diam = Math.max(diam, ring[i].distanceTo(ring[i + sides / 2]));
        }
      prev = ring;
    }
    return {
      area,
      volume: Math.abs(volume),
      arc,
      diam: Math.max(0.01, diam),
      shell: anchor.add(axis),
    };
  }
  function load(a, l) {
    const j = [2, 5, 8][l],
      i = Math.round((a * around) / chamber.windowProfile.tau) % around;
    return (
      (force[(j - 1) * around + i] + 2 * force[j * around + i] + force[(j + 1) * around + i]) / (4 * 0.224)
    );
  }
  function vibrationAt(a, l) {
    const j = [2, 5, 8][l],
      i = j * around + (Math.round((a * around) / chamber.windowProfile.tau) % around);
    return {
      x: u[i] / 0.224,
      v: v[i] / 0.224,
    };
  }
  return {
    vibrationAt,
    load,
    get enabled() {
      return enabled;
    },
    step,
    radius,
    bind,
    measure,
    toggle() {
      enabled = !enabled;
    },
    get stretch() {
      return enabled ? u[N] : 0;
    },
    get peak() {
      return Math.max(...u) - Math.min(...u);
    },
  };
}

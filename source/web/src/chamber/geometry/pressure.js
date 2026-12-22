export function createPressure(chamber) {
  const session = {};
  // Real-valued acoustic pressure on a Cartesian grid. The active mask
  // follows the actual cubic of revolution. Missing neighbours impose
  // zero normal pressure gradient (reflecting wall).
  session.horizontal = true;
  session.inspectWaves = false;
  session.lensZoom = 1;
  const field3D = (() => {
    const n = 45,
      S = n * n,
      N = S * 52,
      dx = 0.02,
      courant = 0.49,
      dt = (dx * courant) / chamber.acoustics.cSound,
      slow = 300;
    const mask = new Uint8Array(N),
      ids = new Int32Array(N),
      delta = [1, -1, n, -n, S, -S];
    const pressure = new Float32Array(N),
      velocity = new Float32Array(N),
      energy = new Float32Array(N);
    const phases = new Float64Array(5),
      drive = new Float64Array(5);
    const at = (x, y, z) => (y + 1) * S + (z + 22) * n + x + 22;
    let impact = null;
    let count = 0,
      last = -1,
      carry = 0,
      bottom = 0,
      height = 0,
      peak = 0,
      rms = 0,
      meters,
      steps = 0;
    const samples = new Float32Array(1024);
    function monitor(node) {
      const a = chamber.synth.audio.createAnalyser();
      a.fftSize = samples.length;
      node.connect(a);
      return a;
    }
    function level(a) {
      a.getFloatTimeDomainData(samples);
      let s = 0;
      for (const v of samples) s += v * v;
      return Math.sqrt(s / samples.length);
    }
    const angles = Float64Array.from(
      {
        length: 41 * 41,
      },
      (_, i) => Math.atan2((i % 41) - 20, Math.floor(i / 41) - 20),
    );
    function fit(rows) {
      bottom = rows[0].y;
      height = rows.at(-1).y - bottom;
      let k = 1;
      count = 0;
      for (let j = 0; j < 49; j++) {
        const y = bottom + (j + 0.5) * dx;
        while (k < rows.length - 1 && rows[k].y < y) k++;
        const a = rows[k - 1],
          b = rows[k];
        const r =
          y >= bottom + height
            ? 0
            : chamber.time.blend(
                a.x,
                b.x,
                chamber.windowProfile.clamp((y - a.y) / Math.max(1e-10, b.y - a.y), 0, 1),
              ) / dx;
        for (let z = -20; z <= 20; z++)
          for (let x = -20; x <= 20; x++) {
            const i = at(x, j, z);
            const rad = r > 0 ? chamber.skin.radius(angles[(z + 20) * 41 + x + 20], r * dx, y) / dx : 0;
            if (rad > 0 && x * x + z * z < rad * rad) {
              if (!mask[i]) {
                let sum = 0,
                  v = 0,
                  e = 0,
                  m = 0;
                for (const d of delta)
                  if (mask[i + d]) {
                    sum += pressure[i + d];
                    v += velocity[i + d];
                    e += energy[i + d];
                    m++;
                  }
                pressure[i] = m ? sum / m : 0;
                velocity[i] = m ? v / m : 0;
                energy[i] = m ? e / m : 0;
              }
              mask[i] = 1;
              ids[count++] = i;
            } else mask[i] = 0;
          }
      }
    }
    function tick(sources, loss) {
      for (let q = 0; q < count; q++) {
        const i = ids[q],
          v = pressure[i];
        const lap =
          mask[i + 1] * (pressure[i + 1] - v) +
          mask[i - 1] * (pressure[i - 1] - v) +
          mask[i + n] * (pressure[i + n] - v) +
          mask[i - n] * (pressure[i - n] - v) +
          mask[i + S] * (pressure[i + S] - v) +
          mask[i - S] * (pressure[i - S] - v);
        velocity[i] = velocity[i] * loss + lap * courant * courant;
      }
      for (let k = 0; k < 5; k++) {
        const f = chamber.acoustics.room.modes[k].b.frequency.value;
        phases[k] = (phases[k] + chamber.windowProfile.tau * f * dt) % chamber.windowProfile.tau;
        const src = sources[k],
          force = drive[k] * Math.cos(phases[k]) * 0.16;
        for (let j = 0; j < src.length; j += 2) velocity[src[j]] += force * src[j + 1];
      }
      let mean = 0;
      for (let q = 0; q < count; q++) mean += velocity[ids[q]];
      mean /= Math.max(count, 1);
      let sum = 0,
        mx = 0;
      for (let q = 0; q < count; q++) {
        const i = ids[q];
        velocity[i] -= mean;
        const p = (pressure[i] = pressure[i] * 0.996 + velocity[i]);
        energy[i] += 0.029 * (p * p - energy[i]);
        sum += energy[i];
        mx = Math.max(mx, Math.abs(p));
      }
      peak = Math.max(mx, peak * 0.982);
      rms = Math.sqrt(sum / Math.max(count, 1));
      steps++;
    }
    function advance(rows, axis, tip, hitSource, answerSource) {
      if (!chamber.acoustics.room?.model || !chamber.synth.playing || chamber.ink.svg) return;
      if (!meters) meters = chamber.acoustics.room.modes.map((m) => monitor(m.g));
      const now = chamber.synth.audio.currentTime,
        elapsed = last < 0 ? 0 : Math.min(0.08, Math.max(0, now - last));
      last = now;
      fit(rows);
      for (let k = 0; k < 5; k++) {
        const a = level(meters[k]);
        const target = chamber.acoustics.roomOn ? Math.tanh(14 * a) : 0;
        drive[k] += (target - drive[k]) * (1 - Math.exp(-elapsed / (target > drive[k] ? 0.035 : 0.15)));
      }
      const stamp =
        chamber.time.leg && chamber.time.motion.hit
          ? chamber.time.leg.begin + chamber.time.motion.hit.at
          : null;
      const excite = chamber.acoustics.roomOn && chamber.ink.orbit && stamp !== null && stamp !== impact;
      if (excite) impact = stamp;
      carry += elapsed / (dt * slow);
      const sources = meters.map((_, k) => {
        const row = rows[Math.floor((rows.length - 1) * [0.79, 0.4, 0.2, 0.32, 0.64][k])];
        const from = [
          tip,
          chamber.acoustics.room.model.anchors[0],
          tip,
          hitSource || chamber.acoustics.room.model.anchors[1],
          answerSource || chamber.acoustics.room.model.anchors[2],
        ][k];
        const angle = Math.atan2(from.x - axis.x, from.z - axis.z) + (k === 2 ? chamber.ink.pi : 0);
        const r = k === 0 ? 0.16 : 0.84;
        const shellR = chamber.skin.radius(angle, row.x, row.y);
        const x = (r * shellR * Math.sin(angle)) / dx,
          z = (r * shellR * Math.cos(angle)) / dx,
          y = (row.y - bottom) / dx - 0.5;
        const list = [];
        for (let j = -3; j <= 3; j++)
          for (let b = -3; b <= 3; b++)
            for (let a = -3; a <= 3; a++) {
              const X = Math.round(x) + a,
                Y = Math.round(y) + j,
                Z = Math.round(z) + b;
              const i = at(X, Y, Z),
                dist = (X - x) ** 2 + (Y - y) ** 2 + (Z - z) ** 2;
              if (dist < 11 && mask[i]) list.push(i, Math.exp(-dist / 3.8));
            }
        return list;
      });
      if (excite) {
        const src = sources[3];
        for (let i = 0; i < src.length; i += 2)
          velocity[src[i]] += 0.5 * chamber.time.motion.hit.amp * src[i + 1];
      }
      const loss =
        Math.exp((-dt * 6.908) / chamber.acoustics.room.model.decay) *
        (chamber.acoustics.roomOn ? 0.986 : 0.91);
      while (carry >= 1) {
        tick(sources, loss);
        carry--;
      }
    }
    function read(x, y, z, raw = false) {
      const ax = x / dx,
        ay = (y - bottom) / dx - 0.5,
        az = z / dx;
      const X = Math.floor(ax),
        Y = Math.floor(ay),
        Z = Math.floor(az);
      const i = at(X, Y, Z),
        u = ax - X,
        v = ay - Y,
        w = az - Z;
      let p = 0,
        e = 0,
        m = 0;
      for (let b = 0; b < 2; b++)
        for (let c = 0; c < 2; c++)
          for (let a = 0; a < 2; a++) {
            const j = i + b * S + c * n + a;
            if (!mask[j]) continue;
            const k = (b ? v : 1 - v) * (c ? w : 1 - w) * (a ? u : 1 - u);
            m += k;
            p += k * pressure[j];
            e += k * energy[j];
          }
      if (m < 1e-6) return [0, 0];
      if (raw) return [p / m, Math.sqrt(e / m)];
      return [
        chamber.windowProfile.clamp(p / (m * (0.009 + 1.55 * rms + peak * 0.1)), -1, 1),
        chamber.windowProfile.clamp(Math.sqrt(e / m) / (0.011 + 1.58 * rms), 0, 1),
      ];
    }
    return {
      advance,
      read,
      get steps() {
        return steps;
      },
      get rms() {
        return rms;
      },
      get peak() {
        return peak;
      },
    };
  })();
  return Object.assign(session, {
    field3D,
  });
}

import { responsePhase } from './bud-spectrum.js';
import { fluidStep, referenceDiameter, referenceTime } from './dynamics.js';

const turn = 2 * Math.PI;

// Fit the complex density in material coordinates. Measuring azimuth
// AFTER concentrating a ring would count our own previous arms as data.
// Mass and fluid velocity, on the other hand, belong to the live tip.
export function createGalaxy(trace, responses, phaseOf = responsePhase) {
  const parents = new Set(trace.nodes.map(node => node.parent));
  const buds = [];
  for (let i = trace.roots; i < trace.nodes.length; i++) {
    if (parents.has(i)) continue;
    const [x, y] = trace.nodes[i].position;
    const curve = responses?.(trace.votes[i]), phase = phaseOf(curve);
    if (phase && (x || y)) buds.push({
      i, curve, phase, theta: Math.atan2(y, x), r2: x * x + y * y,
    });
  }

  const tip = new Float64Array(6);
  let scale, thickness, core2, travel = 0, waves = [];
  let groups = [], resolution, spacing;

  // The shortest resolved wavelength at the rim spans two fluid cells.
  // Include both handednesses and zero pitch frequency in every order.
  function basis(limit, span) {
    if (resolution === limit && spacing === turn / span) return;
    resolution = limit;
    spacing = turn / span;
    groups = [];
    for (let m = 1; m <= limit; m++) {
      const n = Math.floor(Math.sqrt(limit * limit - m * m) / spacing);
      const row = [];
      for (let j = -n; j <= n; j++) row.push({ m, j, p: j * spacing, x: 0, y: 0, dx: 0, dy: 0, xx: 0, yy: 0 });
      groups.push(row);
    }
  }

  function measure(flow, cut, dt, nextCore2) {
    for (const row of groups) for (const w of row) w.x = w.y = w.dx = w.dy = w.xx = w.yy = 0;
    let inertia = 0, momentum = 0;
    for (const { i, curve, phase, theta, r2 } of buds) {
      const mass = flow.readOrbit(i, tip, cut);
      if (!mass) continue;
      const x = tip[0], y = tip[1], lever = x * x + y * y;
      const cross = x * tip[4] - y * tip[3];
      momentum += mass * cross;
      inertia += mass * lever;
      const omega = cross / (lever + referenceDiameter ** 2);
      const u = Math.log((r2 + nextCore2) / (1 + nextCore2)) / 2;
      for (const row of groups) {
        // H(mΩ) is the causal transform of the entire local gap
        // distribution. Advance one complex factor per fluid time bin.
        const m = row[0].m, step = -m * omega * fluidStep;
        const c = Math.cos(step), s = Math.sin(step);
        let a = mass * phase[0], b = mass * phase[1], real = 0, imag = 0;
        for (let k = 1; k < curve.length; k++) {
          const next = c * a - s * b;
          b = s * a + c * b;
          a = next;
          const power = curve[k] - curve[k - 1];
          real += power * a;
          imag += power * b;
        }
        for (const w of row) {
          const angle = m * theta + w.p * u;
          const cos = Math.cos(angle), sin = Math.sin(angle);
          const re = real * cos + imag * sin, im = imag * cos - real * sin;
          w.x += re;
          w.y += im;
          // Differentiate with respect to radial frequency, without
          // re-sampling or rounding the pitch to a whole Fourier bin.
          w.dx += u * im;
          w.dy -= u * re;
          w.xx -= u * u * re;
          w.yy -= u * u * im;
        }
      }
    }
    if (inertia) travel = (travel + dt * momentum / inertia) % turn;
    let peak, power = 0;
    for (const row of groups) for (const w of row) {
      const strength = w.x * w.x + w.y * w.y;
      if (strength > power) { peak = w; power = strength; }
    }
    if (!peak) { waves = []; return; }
    // One bounded Newton correction of |A|² within its peak cell.
    const { m, x, y, dx, dy, xx, yy } = peak;
    const curvature = x * xx + y * yy + dx * dx + dy * dy;
    const limit = Math.sqrt(resolution ** 2 - m ** 2);
    const step = curvature < 0 ? -(x * dx + y * dy) / curvature : 0;
    const p = Math.max(-limit, Math.min(limit, peak.p + Math.max(-spacing / 2, Math.min(spacing / 2, step))));
    const phase = Math.atan2(y, x) + (p - peak.p) * (x * dy - y * dx) / power;

    // Relax a change of resonance over one Stokes time. A convex
    // combination of order-preserving maps still preserves ring order.
    const decay = Math.exp(-dt / referenceTime);
    let found = false;
    for (const w of waves) {
      const same = w.m === peak.m && w.j === peak.j;
      w.weight = decay * w.weight + (same ? 1 - decay : 0);
      if (same) {
        found = true;
        w.p = p;
        w.phase = phase;
      }
    }
    waves = waves.filter(w => w.weight > Number.EPSILON);
    if (!found) waves.push({ m, j: peak.j, p, phase, weight: waves.length ? 1 - decay : 1 });
    return { m, p };
  }

  function map(x, y, z, out, j) {
    const r2 = x * x + y * y;
    const k = (core2 + thickness * r2) / (core2 + r2);
    const u = Math.log((r2 + core2) / (1 + core2)) / 2;
    const theta = Math.atan2(y, x);
    let shift = 0;
    for (const w of waves) {
      // Exact angular flow tan(ψ'/2) = k tan(ψ/2), retaining
      // the quadrant. No branch cut, including for a one-arm mode.
      const psi = w.m * (theta - travel) + w.p * u + w.phase;
      shift += w.weight * 2 / w.m * Math.atan2((k - 1) * Math.sin(psi),
        1 + k + (1 - k) * Math.cos(psi));
    }
    const c = scale * Math.cos(shift), s = scale * Math.sin(shift);
    out[j] = c * x - s * y;
    out[j + 1] = s * x + c * y;
    out[j + 2] = scale * thickness * z;
  }

  function update(beta, radius, flow, cut, dt) {
    if (!beta) {
      waves = [];
      travel = 0;
      return { thickness: 1, arms: 0 };
    }
    const q = beta * beta;
    const nextCore2 = (referenceDiameter / radius) ** 2;
    basis(Math.PI * radius / flow.gridSpacing, Math.log1p(1 / nextCore2) / 2);
    // readOrbit can still invoke the preceding disk map. Commit the
    // new geometry only after every live fluid sample has been read.
    const peak = measure(flow, cut, dt, nextCore2);
    scale = 1 + q * (radius - 1);
    core2 = nextCore2;
    thickness = Math.sqrt(1 - q + q * core2 / (1 + core2));
    return { map, thickness, arms: peak?.m ?? 0, winding: peak ? -peak.p / peak.m : 0 };
  }
  return { update };
}

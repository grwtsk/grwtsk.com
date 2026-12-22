export function createCrests(chamber) {
  const session = {};
  function sample(a, t) {
    const j = t | 0,
      f = t - j;
    // Six-point Lagrange interpolation at log abscissas −2,...,3.
    const b = f + 2,
      c = f + 1,
      d = f - 1,
      e = f - 2,
      g = f - 3;
    return (
      (c * f * d * e * (b * a[j + 3] - g * a[j - 2]) +
        5 * b * f * d * g * (e * a[j - 1] - c * a[j + 2]) +
        10 * b * c * e * g * (f * a[j + 1] - d * a[j])) /
      120
    );
  }
  // This detector only sees the weighted channel. The signed channel includes
  // both extrema. In particular, composite and prime-power crests can pass.
  // Keep the interpolated integer cell fixed when refining the drawing.
  session.stepped = false;
  session.cursor = 34;
  session.peaks = [];
  let centerFrequency = 0;
  let mass = 0;
  let gain = 0;
  function peakAt(y, j, signed, area, total, high) {
    const a = y[j - 1],
      b = y[j],
      c = y[j + 1],
      s = signed ? Math.sign(b) : 1;
    if (s * b <= 0 || s * (b - a) <= 0 || s * (b - c) < 0) return null;
    const offset = (0.5 * (a - c)) / (a - 2 * b + c),
      u = chamber.windowProfile.u0 + (j + offset) * chamber.windowProfile.du;
    const raw = Math.exp(u);
    if (raw < chamber.windowProfile.xmin - 0.005 || raw > chamber.score.xmax + 0.005) return null;
    const x = chamber.windowProfile.clamp(raw, chamber.windowProfile.xmin, chamber.score.xmax),
      bin = Math.round(x);
    let score = b;
    if (signed) {
      const distance = Math.abs(x - bin);
      if (distance > Math.min(0.49, (0.48 * chamber.windowProfile.tau * bin) / high)) return null;
      const strength = (Math.abs(b) * chamber.windowProfile.tau * Math.sqrt(x)) / (u * Math.max(1e-9, area));
      if (strength < 0.055) return null;
      score = strength / (1 + 4 * distance * distance);
    } else if (b < Math.min(0.8 * total, (0.65 * area * u) / (chamber.windowProfile.tau * Math.sqrt(x))))
      return null;
    return {
      x,
      bin,
      score,
      amplitude: signed ? b - 0.25 * (a - c) * offset : null,
    };
  }
  function locateCrests() {
    session.peaks = [];
    centerFrequency = 0;
    mass = 0;
    for (const k of chamber.windowProfile.active) {
      mass += chamber.windowProfile.weights[k];
      centerFrequency += chamber.windowProfile.weights[k] * chamber.windowProfile.Z[k];
    }
    if (mass < 1e-10) return;
    centerFrequency /= mass;
    for (let j = 1; j < chamber.windowProfile.N - 1; j++) {
      const p = peakAt(
        chamber.windowProfile.response,
        j,
        chamber.windowProfile.elliptic,
        chamber.windowProfile.spectralArea,
        mass,
        chamber.windowProfile.shape.high,
      );
      if (!p) continue;
      const last = session.peaks[session.peaks.length - 1];
      if (chamber.windowProfile.elliptic && last?.bin === p.bin) {
        if (p.score > last.score) session.peaks[session.peaks.length - 1] = p;
        continue;
      }
      if (!chamber.windowProfile.elliptic) {
        let l = j,
          r = j;
        while (l > 1 && chamber.windowProfile.response[l - 1] < chamber.windowProfile.response[l]) l--;
        while (
          r < chamber.windowProfile.N - 2 &&
          chamber.windowProfile.response[r + 1] < chamber.windowProfile.response[r]
        )
          r++;
        p.l = l;
        p.r = r;
      }
      session.peaks.push(p);
    }
  }
  function channel(x, realOnly = false) {
    const u = Math.log(x);
    let re = 0,
      im = 0;
    for (const k of chamber.windowProfile.active) {
      const angle = chamber.windowProfile.Z[k] * u;
      re -= chamber.windowProfile.weights[k] * Math.cos(angle);
      if (!realOnly) im -= chamber.windowProfile.weights[k] * Math.sin(angle);
    }
    return {
      re,
      im,
    };
  }
  // The phase derivative supplies two search seeds. Constrain each to the
  // first significant crest's basin so a vanishing channel cannot skip a peak.
  function snap(peak, seed) {
    if (!peak || peak.amplitude !== null) return peak;
    let j = chamber.windowProfile.clamp(
      Math.round((Math.log(seed) - chamber.windowProfile.u0) / chamber.windowProfile.du),
      peak.l,
      peak.r,
    );
    while (j < peak.r && chamber.windowProfile.response[j + 1] > chamber.windowProfile.response[j]) j++;
    while (j > peak.l && chamber.windowProfile.response[j - 1] > chamber.windowProfile.response[j]) j--;
    let u = chamber.windowProfile.u0 + j * chamber.windowProfile.du;
    for (const h of [chamber.windowProfile.du * 0.6, chamber.windowProfile.du * 0.04]) {
      const a = channel(Math.exp(u - h)).re,
        b = channel(Math.exp(u)).re,
        c = channel(Math.exp(u + h)).re;
      if (a + c < 2 * b) u += chamber.windowProfile.clamp((0.5 * (a - c)) / (a - 2 * b + c), -1, 1) * h;
    }
    peak.x = chamber.windowProfile.clamp(Math.exp(u), chamber.windowProfile.xmin, chamber.score.xmax);
    peak.amplitude = channel(peak.x).re;
    return peak;
  }
  function atCursor() {
    const x = session.cursor,
      { re, im } = channel(x),
      power = re * re + im * im;
    let phase = null,
      scale = 0;
    if (centerFrequency && power > 1e-20 * Math.max(1, mass * mass)) {
      phase = Math.atan2(im, re);
      const h = x * 1e-6,
        a = channel(x - h),
        b = channel(x + h);
      const slope = ((b.im - a.im) * re - (b.re - a.re) * im) / (2 * h * power * centerFrequency);
      scale = Math.min(Math.abs(slope), Math.log(chamber.score.xmax / chamber.windowProfile.xmin));
    }
    let prev = null,
      next = null;
    // Peak navigation is independent of canvas width and zoom.
    const epsilon = 1e-7,
      anchor = chamber.resolutionStudy.cursorCell();
    for (const p of session.peaks) {
      if (p.x < x - epsilon && (!session.stepped || p.bin < anchor)) prev = p;
      else if (p.bin > anchor && p.x > x + epsilon) {
        next = p;
        break;
      }
    }
    return {
      re,
      im,
      phase,
      prev: snap(prev, x * Math.exp(-scale)),
      next: snap(next, x * Math.exp(scale)),
    };
  }
  function firstDivisor(n) {
    for (let d = 2; d * d <= n; d++) if (n % d === 0) return d;
    return n;
  }
  // Reference arithmetic is restricted to independent verification.
  // Exact count for the small primes in the viewport. A residue histogram
  // gives #y for each x, and the point at infinity contributes one. The bad
  // local factor at 2 is 1. The counts never enter the cosine synthesis.
  function countTrace(p) {
    if (p === 2) return 0;
    const solutions = new Uint8Array(p);
    for (let y = 0; y < p; y++) solutions[(y * y) % p]++;
    let count = 1;
    for (let x = 0; x < p; x++) count += solutions[(((x * x) % p) * x - x + p) % p];
    return p + 1 - count;
  }
  const traces = new Map();
  function normalized(p) {
    if (!traces.has(p)) {
      if (traces.size > 256) traces.clear();
      traces.set(p, countTrace(p));
    }
    return traces.get(p) / Math.sqrt(p);
  }
  // The local explicit-formula spike has scale log(x)·∫B/(2π√x).
  // Undo that scale for display. The finite sum has residuals at primes.
  // Only the stems have the exact values a_p/√p. No values are fitted to them.
  function traceScale(x) {
    return (
      (chamber.windowProfile.tau * Math.sqrt(x)) /
      (Math.log(x) * Math.max(1e-9, chamber.windowProfile.spectralArea))
    );
  }
  return Object.assign(session, {
    peakAt,
    firstDivisor,
    atCursor,
    locateCrests,
    normalized,
    sample,
    traceScale,
    channel,
  });
}

import { span } from './predictor.js';
import { checkpoints, curveZeros } from './apertures.js';

export function createWindowProfile(chamber) {
  const session = {};
  const zetaZeros = new Float64Array();
  const fullHeight = checkpoints[0][0];
  session.radial = true;
  session.elliptic = false;
  session.Z = zetaZeros;
  const tau = 2 * Math.PI,
    H = fullHeight,
    xmin = 2;
  const clamp = (x, l, h) => Math.max(l, Math.min(h, x));
  const cubic = (t, a, b, c, d) => {
    const v = 1 - t;
    return a * v * v * v + 3 * t * v * (v * b + t * c) + t * t * t * d;
  };
  const init = () => ({
    low: 0,
    bits: 19,
    high: H,
    r1: 1.19,
    h1: 0.065,
    r2: 0.845,
    h2: 0.555,
  });
  session.shape = init();
  session.start = 2;
  session.span = span;
  function widthAt(g, profile = session.shape) {
    const { low, high, r1, h1, r2, h2 } = profile;
    if (g <= low || g >= high) return 0;
    const f = (g - low) / (high - low);
    let a = 0,
      b = 1;
    for (let j = 0; j < 40; j++) {
      const t = (a + b) * 0.5;
      if (cubic(t, 0, h1, h2, 1) < f) a = t;
      else b = t;
    }
    return clamp(cubic((a + b) * 0.5, 0, r1, r2, 0), 0, 1);
  }

  // All wave samples are independent of the reference dots. Cache the basis on
  // a log grid and evaluate the visible grid with six-point interpolation.
  const du = tau / (330 * 10),
    u0 = Math.log(xmin) - 4 * du;
  const N = Math.ceil((Math.log(830000) - u0) / du) + 5;
  function makeBank(zeros) {
    const basis =
      zeros === zetaZeros
        ? null
        : zeros.map((g) => {
            const row = new Float32Array(N);
            for (let j = 0; j < N; j++) row[j] = -Math.cos(g * (u0 + j * du));
            return row;
          });
    return {
      zeros,
      basis,
      weights: new Float64Array(zeros.length),
      response: new Float64Array(N),
      active: [],
    };
  }
  const zBank = makeBank(zetaZeros);
  session.eBank = null;
  session.weights = zBank.weights;
  session.response = zBank.response;
  session.active = zBank.active;
  function bindBank(toCurve) {
    if (toCurve && !session.eBank) session.eBank = makeBank(curveZeros);
    session.elliptic = toCurve;
    ({
      zeros: session.Z,
      weights: session.weights,
      response: session.response,
      active: session.active,
    } = toCurve ? session.eBank : zBank);
  }
  session.spectralArea = 0;
  function populate(bank) {
    const { zeros, weights, basis, response, active } = bank;
    response.fill(0);
    active.length = 0;
    for (let k = 0; k < zeros.length; k++) {
      if ((weights[k] = widthAt(zeros[k])) > 0) active.push(k);
    }
    let k = 0;
    for (; k + 3 < active.length; k += 4) {
      const a = active[k],
        b = active[k + 1],
        c = active[k + 2],
        d = active[k + 3];
      const a0 = basis[a],
        a1 = basis[b],
        a2 = basis[c],
        a3 = basis[d];
      const w0 = weights[a],
        w1 = weights[b],
        w2 = weights[c],
        w3 = weights[d];
      for (let j = 0; j < N; j++) response[j] += w0 * a0[j] + w1 * a1[j] + w2 * a2[j] + w3 * a3[j];
    }
    for (; k < active.length; k++) {
      const row = basis[active[k]],
        weight = weights[active[k]];
      for (let j = 0; j < N; j++) response[j] += weight * row[j];
    }
  }
  function spectrum() {
    const { high, low, r1, r2, h1, h2 } = session.shape;
    session.spectralArea = (high - low) * 0.15 * (r1 * (1 + h2) + r2 * (2 - h1));
    const handles = chamber.inputs?.bindShape(chamber.score.automatic ? null : session.shape);
    if (session.elliptic) {
      session.frame = null;
      populate(session.eBank);
      return;
    }

    // The same Rust selection drives the sample ticks, wave, pitch energy
    // and recoverable rank in each occupied band. Never repeat a knot.
    const frame = chamber.affine.sample(
      chamber.crests.cursor,
      handles ? { ...handles, bits: session.shape.bits } : session.shape,
    );
    session.frame = frame;
    const size = frame.samples.length / 4;
    if (zBank.zeros.length !== size) {
      zBank.zeros = new Float64Array(size);
      zBank.weights = new Float64Array(size);
      chamber.synth.zPitch = new Uint8Array(size);
    }
    session.Z = session.zetaZeros = zBank.zeros;
    session.weights = zBank.weights;
    session.active.length = 0;
    for (let i = 0; i < size; i++) {
      session.Z[i] = frame.samples[4 * i + 1];
      session.weights[i] = frame.samples[4 * i + 2];
      chamber.synth.zPitch[i] = frame.samples[4 * i + 3];
      if (session.weights[i] > 0) session.active.push(i);
    }
  }
  return Object.assign(session, {
    u0,
    du,
    xmin,
    clamp,
    tau,
    N,
    widthAt,
    zBank,
    init,
    checkpoints,
    spectrum,
    zetaZeros,
    curveZeros,
    H,
    bindBank,
  });
}

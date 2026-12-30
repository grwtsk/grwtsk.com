import { responsePhase } from './bud-spectrum.js';
import { fluidStep } from './dynamics.js';
import { budField } from './interference.js';
import { diameter, memoryGraph, primeShares, survival } from './memory.js';
import { playbackInterval, primePredictor } from './predictor.js';
import { memoryStore } from './storage.js';

const still = () => 0;

// The same causal transform as the disk, evaluated at the predicted
// angular frequency. A delay bin contains a difference of cumulative
// coherent powers. Retain its sign in the complex plane until detection.
function sample(tip, angle, cos, sin) {
  if (tip.angle === angle) return;
  tip.angle = angle;
  const { curve, phase } = tip;
  // Horner evaluation of the polynomial in exp(i angle). Cache only
  // the latest exact frequency for stationary buds and repeated cues.
  let re = curve ? 0 : 1, im = 0;
  if (curve) for (let k = curve.length - 1; k > 0; k--) {
    const x = re + (curve[k] - curve[k - 1]);
    re = cos * x - sin * im;
    im = sin * x + cos * im;
  }
  tip.x = re * phase[0] - im * phase[1];
  tip.y = im * phase[0] + re * phase[1];
}

function collisionField(trace, responses) {
  const { rows } = memoryGraph(trace.targets, trace.weightUnit);
  const channels = new Map(), tips = new Map();
  for (const { label, partner, field } of trace.targets) {
    if (!field?.source || partner == null) continue;
    if (!channels.has(label)) channels.set(label, new Map());
    channels.get(label).set(partner, field.source);
  }
  const parents = new Set(trace.nodes.map(n => n.parent));
  for (let node = trace.roots; node < trace.nodes.length; node++) {
    if (parents.has(node)) continue;
    const votes = trace.votes[node], shares = primeShares(votes);
    if (!shares.size) continue;
    const curve = responses?.(votes);
    // Production spectra count a zero shared by several contacts once.
    const phase = responsePhase(curve) ?? budField(votes)?.source;
    if (phase) tips.set(node, { node, shares, curve, phase });
  }

  const paths = new Map();
  let cue, start;
  function begin(node, clock) {
    cue = tips.get(node);
    start = clock;
    paths.clear();
    for (const [p, share] of cue.shares) {
      const row = rows.get(p);
      if (!row) continue;
      // A learned repetition has a zero-length path of unit transfer.
      function connect(q, weight, source) {
        let path = paths.get(q);
        if (!path) paths.set(q, path = { edges: [], total: 0 });
        const w = share * weight;
        path.edges.push({ w, d: diameter(row, q), source });
        path.total += w;
      }
      connect(p, 1, [1, 0]);
      for (const [q, source] of channels.get(p) ?? []) connect(q, row.prior.get(q), source);
    }
  }

  function prepare(estimates, clock, activity, rate = 1) {
    // Intervals follow real gesture timestamps. Gap delays use the
    // simulation's clock, so convert one bin to seconds before sampling.
    const turn = -2 * Math.PI * fluidStep / rate;
    for (const [q, path] of paths) {
      const estimate = estimates.get(q);
      path.surviving = 0;
      if (!estimate) continue;
      let x = 0, y = 0;
      for (const { w, d, source } of path.edges) {
        const f = survival(clock.drag - start.drag, clock.path - start.path, d);
        const gain = w * Math.sqrt(f);
        x += gain * source[0];
        y += gain * source[1];
        path.surviving += w * f;
      }
      const scale = Math.sqrt(estimate.mass / (1 + estimate.recent)) / path.total;
      path.x = scale * x;
      path.y = scale * y;
      path.surviving /= path.total;
      path.interval = estimate.interval;
    }

    for (const tip of tips.values()) {
      let contrast = 0, power = 0;
      const motion = activity(tip.node);
      for (const [q, share] of tip.shares) {
        const path = paths.get(q);
        if (!path?.surviving) continue;
        const angle = turn / playbackInterval(path.interval, motion);
        const c = Math.cos(angle), s = Math.sin(angle);
        sample(cue, angle, c, s);
        sample(tip, angle, c, s);
        const x = path.x * cue.x - path.y * cue.y;
        const y = path.x * cue.y + path.y * cue.x;
        const incident = x * x + y * y;
        if (!incident) continue;
        const local = tip.x * tip.x + tip.y * tip.y;
        // Signed interference relative to incoherent power. Equal and
        // opposite waves cancel. Equal, in-phase waves double the power.
        const cross = 2 * (x * tip.x + y * tip.y);
        const signed = Math.max(-1, Math.min(1, cross / (incident + local)));
        contrast += share * signed;
        power += share * path.surviving * (1 + signed) / 2;
      }
      tip.contrast = contrast;
      tip.power = power;
    }
  }

  return { begin, prepare, has: node => tips.has(node),
    power: node => tips.get(node)?.power ?? 0, at: node => tips.get(node)?.contrast ?? 0 };
}

// Only observe() admits evidence. A forecast can apply pressure and
// modulate already sounding notes, but can never become the next input.
export function createRecall(trace, responses, { win, medium = () => undefined, store } = {}) {
  const local = store ?? (win && memoryStore(win, trace, medium));
  const prediction = primePredictor(trace, medium, local);
  let field;

  function observe(node, now) {
    field ??= collisionField(trace, responses);
    if (!field.has(node) || !Number.isFinite(now)) return false;
    field.begin(node, prediction.observe(node, now));
    // Provide the immediate response before the first playback frame.
    prediction.advance(now, [], still, field);
    return true;
  }

  return {
    observe, acknowledge: prediction.acknowledge, stop: prediction.stop,
    advance: (now, visible, activity = still) => prediction.advance(now, visible, activity, field),
    at: node => prediction.running ? field.at(node) : 0,
    get running() { return prediction.running; },
    get pressure() { return prediction.pressure; },
  };
}

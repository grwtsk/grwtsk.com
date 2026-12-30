import { primeMemory, primeShares } from './memory.js';

// Only playback is tempo limited. Memory keeps the measured gaps.
export function playbackInterval(interval, motion) {
  return Math.min(4, Math.max(0.25, interval)) / (1 + 0.25 * motion);
}

// One causal loop per presentation. Prime evidence changes at an onset.
// Motion and visibility can change the winner and its clock on every draw.
export function primePredictor(trace, medium = () => undefined, store, collective) {
  const tips = new Map();
  let memory, current, context, last, phase, forecast;
  function tip(node) {
    if (!tips.has(node)) tips.set(node, primeShares(trace.votes[node]));
    return tips.get(node);
  }

  function begin(chord, before, now) {
    last = now;
    current = chord;
    context = before;
    phase = 0;
    forecast = undefined;
    memory.enter(chord);
  }

  function observe(node, now) {
    const chord = tip(node);
    if (!chord.size) return;
    memory ??= store?.open() ?? primeMemory(trace.targets, trace.weightUnit);
    const before = memory.observe(chord, now, medium());
    begin(chord, before, now);
    collective?.request(memory, trace.buds?.get(node)?.prime ?? node, now);
    if (before) store?.checkpoint(memory);
    return memory.clock;
  }

  function advance(now, visible, activity, field) {
    if (!current) return;
    const dt = Math.max(0, now - last);
    last += dt;
    const fluid = medium();
    memory.advance(now, fluid);
    const estimates = memory.predict(current, context, collective?.shared);
    field?.prepare(estimates, memory.clock, activity, fluid?.rate);
    let best = 0, label, node, interval, power;
    for (const dot of visible) {
      const weight = field?.power(dot.node) ?? 1;
      if (!weight) continue;
      const motion = activity(dot.node);
      for (const [p, share] of tip(dot.node)) {
        const e = estimates.get(p);
        if (!e) continue;
        const score = weight * e.mass * (1 + motion) * Math.sqrt(share) / (1 + e.recent);
        if (score <= best) continue;
        best = score;
        node = dot.node;
        label = p;
        power = weight;
        interval = playbackInterval(e.interval, motion);
      }
    }
    if (!best) {
      forecast = undefined;
      return;
    }
    // Integrate tempo instead of moving a deadline backwards. A late
    // frame can produce at most one note and never a burst of attacks.
    phase = Math.min(1, phase + dt / interval);
    forecast = { node, label, phase, interval, strength: power * Math.sin(Math.PI * phase) ** 2, due: phase === 1 };
    return forecast;
  }

  // Playback consumes the current declaration without changing the
  // gesture context, recent mass, transition counts or timing evidence.
  function acknowledge(now) {
    if (!forecast?.due) return false;
    phase = 0;
    last = Math.max(now, last);
    forecast = undefined;
    return true;
  }

  function reply(now) {
    if (!forecast?.due) return;
    const { label } = forecast;
    begin(new Map([[label, 1]]), current, now);
    collective?.request(memory, -label, now);
  }

  function stop() {
    if (memory) {
      store?.close(memory);
      collective?.stop(memory);
      if (store) memory = undefined;
      else memory.breakPhrase();
    }
    current = context = forecast = undefined;
  }
  return { observe, advance, acknowledge, reply, stop,
    get running() { return !!current; },
    get pressure() { return forecast; },
  };
}

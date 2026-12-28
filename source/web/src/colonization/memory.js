import { dragCoefficient, referenceDiameter, referenceMass, referenceViscosity } from './dynamics.js';

// Preserve the prime identities of a chord, even when two primes share
// a piano key. Each gesture has unit mass regardless of the size of the bud.
export function primeShares(votes) {
  const shares = new Map();
  let total = 0;
  for (const { label, weight = 1 } of votes) {
    if (!Number.isSafeInteger(label) || label < 2 || !(weight > 0)) continue;
    shares.set(label, (shares.get(label) ?? 0) + weight);
    total += weight;
  }
  for (const [p, w] of shares) shares.set(p, w / total);
  return shares;
}

// One sparse row per source prime. C_p counts all pairs of zeros meeting
// at p. A transition to q scales its volume by the relative support of
// that link, so stronger-than-average links have a longer relaxation.
export function primeMemory(targets, unit) {
  const rows = new Map(), recent = new Map();
  let sum = 0;
  for (const { label, partner, weight = 1, color } of targets) {
    if (!rows.has(label)) rows.set(label, {
      prior: new Map(), learned: new Map(), collisions: color?.reduce((a, b) => a + b), total: 0,
    });
    const row = rows.get(label);
    if (partner != null) row.prior.set(partner, weight);
    row.total += weight;
    sum += weight;
  }
  unit ??= targets.length ? sum / targets.length : 1;
  let volume = 0;
  for (const row of rows.values()) {
    row.volume = (row.collisions || row.total) / unit;
    volume += row.volume;
    for (const [p, w] of row.prior) row.prior.set(p, w / row.total);
  }
  const tempo = { d: rows.size ? Math.cbrt(volume / rows.size) : 1 };
  let clock = { drag: 0, path: 0 }, last, time;

  // Integrate dimensionless viscous exposure and travel in reference
  // diameters. The same clocks apply to every stored moment, even when
  // the player is silent. Read the current solver after a view reset.
  function advance(now, { viscosity = referenceViscosity, slip = 0 } = {}) {
    time ??= now;
    if (now <= time) return;
    const dt = now - time;
    time = now;
    clock = {
      drag: clock.drag + dt * dragCoefficient(viscosity) / referenceMass,
      path: clock.path + dt * slip / referenceDiameter,
    };
  }

  function survival(at, d) {
    return Math.exp(-(clock.drag - at.drag) / (d * d) - (clock.path - at.path) / d);
  }

  function retain(stat) {
    if (stat.at === clock) return;
    const factor = stat.at ? survival(stat.at, stat.d) : 0;
    stat.mass = (stat.mass || 0) * factor;
    stat.moment = (stat.moment || 0) * factor;
    stat.at = clock;
  }

  function record(stat, mass, gap) {
    retain(stat);
    stat.mass += mass;
    stat.moment += mass * gap;
  }

  // Factor the gesture distributions over directed prime pairs. Repeated
  // transitions share sufficient statistics for occurrence and duration.
  // A third prime indexes context without storing a list of events.
  function observe(chord, now, medium) {
    advance(now, medium);
    const previous = last;
    last = { chord, time: now, at: clock };
    if (!previous || previous.time > now) return;
    const gap = now - previous.time;
    const before = new Map();
    for (const [p, a] of previous.chord) {
      if (!rows.has(p)) rows.set(p, { volume: 1, prior: new Map(), learned: new Map() });
      const row = rows.get(p);
      const carry = a * survival(previous.at, Math.cbrt(row.volume));
      if (carry) before.set(p, carry);
      for (const [q, b] of chord) {
        const support = row.prior.has(q) ? row.prior.get(q) * row.prior.size : 1;
        const d = Math.cbrt(row.volume * support);
        const mass = a * b * survival(previous.at, d);
        if (!mass) continue;
        let edge = row.learned.get(q);
        if (!edge) row.learned.set(q, edge = { d, via: new Map() });
        record(edge, mass, gap);
        record(tempo, mass, gap);
        if (previous.before) for (const [r, c] of previous.before) {
          if (!edge.via.has(r)) edge.via.set(r, { d });
          record(edge.via.get(r), mass * c, gap);
        }
      }
    }
    last.before = before;
    return before;
  }

  // Generated notes affect repetition and physics only. They never
  // contribute a transition or timing sample to the player's model.
  function enter(chord) {
    for (const [p, w] of chord) {
      if (!recent.has(p)) recent.set(p, { d: Math.cbrt(rows.get(p)?.volume ?? 1) });
      record(recent.get(p), w, 0);
    }
  }

  function predict(chord, before) {
    const estimates = new Map();
    retain(tempo);
    const beat = (1 + tempo.moment) / (1 + tempo.mass);
    function add(label, mass, moment) {
      if (!mass) return;
      let e = estimates.get(label);
      if (!e) estimates.set(label, e = { mass: 0, interval: 0, recent: 0 });
      e.mass += mass;
      e.interval += moment;
    }
    for (const [p, a] of chord) {
      const row = rows.get(p);
      if (!row) continue;
      for (const [q, prior] of row.prior) add(q, a * prior, a * prior * beat);
      for (const [q, edge] of row.learned) {
        retain(edge);
        if (!edge.mass) {
          row.learned.delete(q);
          continue;
        }
        add(q, a * edge.mass, a * edge.moment);
        if (before) for (const [r, b] of before) {
          const context = edge.via.get(r);
          if (!context) continue;
          retain(context);
          add(q, a * b * context.mass, a * b * context.moment);
        }
      }
    }
    if (!estimates.size) for (const [p, w] of chord) add(p, w, w * beat);
    for (const [p, e] of estimates) {
      e.interval /= e.mass;
      if (!recent.has(p)) continue;
      const stat = recent.get(p);
      retain(stat);
      e.recent = stat.mass;
    }
    return estimates;
  }

  function breakPhrase() {
    last = undefined;
    recent.clear();
  }
  return { observe, predict, enter, advance, breakPhrase };
}

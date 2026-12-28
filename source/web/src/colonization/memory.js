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
export function memoryGraph(targets, unit) {
  const rows = new Map();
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
  return { rows, unit, tempoDiameter: rows.size ? Math.cbrt(volume / rows.size) : 1 };
}

export function diameter(row, q) {
  const support = row.prior.has(q) ? row.prior.get(q) * row.prior.size : 1;
  return Math.cbrt(row.volume * support);
}

export function survival(drag, path, d) {
  return Math.exp(-drag / (d * d) - path / d);
}

// With the drive off, integrate the decaying slip exactly and measure
// aggregate volume in individual collisions. Both stores use this law.
export function unforced(dt, unit, { viscosity, slip, release }) {
  const scale = Math.cbrt(unit);
  return {
    drag: dt * dragCoefficient(viscosity) / (referenceMass * scale ** 2),
    path: -slip * release * Math.expm1(-dt / release) / (referenceDiameter * scale),
  };
}

export function primeMemory(targets, weightUnit, saved, wall = Date.now()) {
  const { rows, unit, tempoDiameter } = memoryGraph(targets, weightUnit);
  const tempo = { d: tempoDiameter }, recent = new Map();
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

  function since(at, d) {
    return survival(clock.drag - at.drag, clock.path - at.path, d);
  }

  function retain(stat) {
    if (stat.at === clock) return;
    const factor = stat.at ? since(stat.at, stat.d) : 0;
    stat.mass = (stat.mass || 0) * factor;
    stat.moment = stat.mass ? (stat.moment || 0) * factor : 0;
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
      const carry = a * since(previous.at, Math.cbrt(row.volume));
      if (carry) before.set(p, carry);
      for (const [q, b] of chord) {
        const d = diameter(row, q);
        const mass = a * b * since(previous.at, d);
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

  // The shared projection already includes the requested motif context.
  // Keep it separate from offline learning so our votes count only once.
  function projection({ tempo: [mass, moment], edges }, at) {
    const learned = new Map();
    for (const [p, q, mass, moment] of edges) {
      if (!learned.has(p)) learned.set(p, new Map());
      learned.get(p).set(q, { d: diameter(rows.get(p), q), mass, moment, at });
    }
    return { learned, beat: { d: tempoDiameter, mass, moment, at } };
  }

  function predict(chord, before, shared) {
    const estimates = new Map();
    const timing = shared?.beat ?? tempo;
    retain(timing);
    const beat = (1 + timing.moment) / (1 + timing.mass);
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
      const learned = shared ? shared.learned.get(p) : row.learned;
      if (!learned) continue;
      for (const [q, edge] of learned) {
        retain(edge);
        if (!edge.mass) {
          learned.delete(q);
          continue;
        }
        add(q, a * edge.mass, a * edge.moment);
        if (!shared && before) for (const [r, b] of before) {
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

  // Materialize each lazy statistic at one common exposure. Only player
  // totals survive a visit, never the last chord, recent notes or cue.
  function snapshot({ viscosity = referenceViscosity, slip = 0, releaseTime } = {}, savedAt = Date.now()) {
    const edges = [];
    retain(tempo);
    for (const [p, row] of rows) for (const [q, edge] of row.learned) {
      retain(edge);
      if (!edge.mass) {
        row.learned.delete(q);
        continue;
      }
      const via = [];
      for (const [r, stat] of edge.via) {
        retain(stat);
        if (stat.mass) via.push([r, stat.mass, stat.moment]);
        else edge.via.delete(r);
      }
      edges.push([p, q, edge.mass, edge.moment, via]);
    }
    const release = releaseTime?.() ?? referenceMass / dragCoefficient(viscosity);
    return { unit, savedAt, viscosity, slip, release, tempo: [tempo.mass, tempo.moment], edges };
  }

  if (saved && saved.unit === unit) {
    const { savedAt, viscosity, slip, release, edges } = saved;
    function check(ok) {
      if (!ok) throw new RangeError('Invalid prime memory');
    }
    const valid = n => Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER;
    check(Number.isSafeInteger(savedAt) && savedAt >= 0 && valid(viscosity) && viscosity > 0 &&
      valid(slip) && valid(release) && release > 0 && Array.isArray(edges));
    function restore(stat, mass, moment) {
      check(valid(mass) && valid(moment) && (mass || !moment));
      Object.assign(stat, { mass, moment, at: clock });
    }
    check(Array.isArray(saved.tempo) && saved.tempo.length === 2);
    restore(tempo, ...saved.tempo);
    for (const [p, q, mass, moment, via] of edges) {
      const row = rows.get(p);
      check(row && rows.has(q) && !row.learned.has(q) && Array.isArray(via));
      const edge = { d: diameter(row, q), via: new Map() };
      restore(edge, mass, moment);
      for (const [r, count, duration] of via) {
        check(rows.has(r) && !edge.via.has(r));
        const stat = { d: edge.d };
        restore(stat, count, duration);
        edge.via.set(r, stat);
      }
      row.learned.set(q, edge);
    }
    clock = unforced(Math.max(0, (wall - savedAt) / 1000), unit, saved);
  }

  function breakPhrase() {
    last = undefined;
    recent.clear();
  }
  return { observe, predict, enter, advance, breakPhrase, snapshot, projection, get clock() { return clock; } };
}

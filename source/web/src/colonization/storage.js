import { primeMemory } from './memory.js';

const original = 'colonization.memory.v1';
const snapshots = [
  ['colonization.memory.v3', 4645248.693079365],
  ['colonization.memory.v2', 1462764.0271599658],
  [original, 9151048.199885942],
];

// Storage belongs to this presentation and origin. Opening it on the
// first gesture includes time spent on an idle page in the away interval.
export function memoryStore(win, trace, medium) {
  const key = trace.buds ? 'colonization.memory.v4' : original;
  let previous, fallback, pending;

  function open() {
    try {
      if (!fallback) previous = win.localStorage.getItem(key);
      let data = fallback ?? JSON.parse(previous);
      // Local snapshots already contain materialized source-prime moments.
      // Carry them forward once, applying the new graph's decay from
      // savedAt. Leave the prior keys intact for old tabs and rollback.
      if (!fallback && previous === null && key !== original) {
        for (const [name, unit] of snapshots) {
          const raw = win.localStorage.getItem(name);
          if (raw === null) continue;
          const old = JSON.parse(raw);
          // An invalid newer snapshot cannot revive an older pattern.
          if (old?.unit !== unit) break;
          const active = new Set(trace.targets.map(t => t.label));
          const edges = old.edges.filter(([p, q]) => active.has(p) && active.has(q))
            .map(([p, q, mass, moment, via]) => [p, q, mass, moment, via.filter(([r]) => active.has(r))]);
          data = { ...old, edges, unit: trace.weightUnit };
          break;
        }
      }
      return primeMemory(trace.targets, trace.weightUnit, data, win.Date.now());
    } catch {
      // A storage denial or a malformed snapshot must never block a chord.
      return primeMemory(trace.targets, trace.weightUnit);
    }
  }

  function save(memory) {
    pending = undefined;
    const fluid = medium();
    memory.advance(win.performance.now() / 1000, fluid);
    const data = memory.snapshot(fluid, win.Date.now());
    if (!previous && !fallback && !data.edges.length && !data.tempo[0]) return;
    try {
      // A different tab may have taught a newer pattern or cleared it.
      if (win.localStorage.getItem(key) !== previous) return;
      const json = JSON.stringify(data);
      win.localStorage.setItem(key, json);
      previous = json;
      fallback = undefined;
    } catch {
      // Private browsing and quota failures still allow in-page recall.
      fallback = data;
    }
  }

  function checkpoint(memory) {
    if (pending === undefined) pending = win.setTimeout(() => save(memory), 0);
  }

  function close(memory) {
    win.clearTimeout(pending);
    save(memory);
  }
  return { open, checkpoint, close };
}

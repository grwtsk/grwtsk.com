// One anonymous exchange per onset. Positive notes name a bud in the
// common trace, negative notes query a predicted prime. The server gets
// neither the local fallback model nor a persistent visitor identifier.
export function collectivePlayer(win, medium) {
  let latest, shared, last, player, prior;

  async function request(memory, note, now) {
    const at = memory.clock;
    const input = { note };
    latest = input;
    shared = undefined;
    try {
      const { path } = at;
      if (last) {
        const dt = Math.max(0, now - last.now);
        const seconds = Math.min(4, dt);
        const flow = medium();
        input.motion = { seconds, path: dt ? (path - last.path) * seconds / dt : 0,
          slip: flow.slip, release: flow.releaseTime() };
      }
      if (note > 0) {
        if (player) {
          input.before = player.note;
          input.train = { id: win.crypto.randomUUID(), gap: now - player.now, path: path - player.path };
          if (prior) Object.assign(input.train, {
            via: prior.note, priorGap: player.now - prior.now, priorPath: player.path - prior.path,
          });
        }
        prior = player;
        player = { note, now, path };
      } else if (note < 0) input.before = last.note;
      last = { note, now, path };
      const response = await win.fetch('/api/memory', {
        method: 'POST', credentials: 'omit', keepalive: true,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
      });
      if (!response.ok || !note) return;
      const projection = await response.json();
      if (latest === input) shared = memory.projection(projection, at);
    } catch {
      // Playback and the independent local predictor work during outages.
      // Replaying old contributions later would give them the wrong age.
    }
  }

  function stop(memory) {
    if (last) request(memory, 0, win.performance.now() / 1000);
    latest = shared = last = player = prior = undefined;
  }
  return { request, stop, get shared() { return shared; } };
}

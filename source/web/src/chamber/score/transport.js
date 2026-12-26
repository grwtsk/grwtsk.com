import { ticksForGap } from '../../domain/score-map.js';
import { dayTicks, finishAt } from './predictor.js';

export const durationForGap = (gap) => (86400 * ticksForGap(gap)) / dayTicks;

// The audio clock owns the score. Preparing a successor never moves the
// displayed aperture. A late worker stalls at the crossing, never skips it.
export function createTransport({ score, audio, render, onError, makeFrame }) {
  let current, timer, animation;
  let running = false, live = false, disposed = false, generation = 0;
  const queue = [];

  function leg(p, previous) {
    const block = score.at(p);
    if (!block) return null;
    const next = p === finishAt ? p : block.points.find((q) => q > p);
    if (!block.points.includes(p) || !next || next > finishAt)
      throw new Error('Missing spectral crossing at ' + p);
    const nominal = next === p ? 0 : durationForGap(next - p);
    const frame = makeFrame(block, p, next, nominal);
    if (!frame) return null;
    // Let tempo move over several strikes and timing over a single strike.
    // Displace shared boundaries, never the first or last one. The differences
    // telescope, so even the most expressive performance lasts one day.
    const tempo = 0.6 * (previous?.tempo ?? 0) + 0.4 * (frame.phrasing?.tempo ?? 0);
    let shift = 0;
    if (next !== finishAt) {
      const following = block.points.find(q => q > next);
      const adjacent = durationForGap(following ? following - next : 1);
      const room = Math.min(nominal, adjacent);
      shift = Math.min(0.2, 0.15 * room) * tempo + 0.018 * (frame.phrasing?.timing ?? 0);
    }
    const duration = nominal + shift - (previous?.shift ?? 0);
    return { block, frame, duration, shift, tempo, progress: 0 };
  }

  function schedule(event, boundary) {
    const offset = event.progress * event.duration;
    const when = audio.schedule(event.frame, event.duration, boundary, offset);
    event.begin = when - offset;
    event.end = event.begin + event.duration;
    queue.push(event);
  }

  function fill() {
    if (!live || !current) return;
    if (!queue.length) {
      score.enter(current.block);
      schedule(current);
    }
    while (queue.length < 8) {
      const last = queue.at(-1);
      // Compute well ahead of short gaps. No event advances the picture
      // until its own audio boundary, even if the next aperture is ready.
      if (last.end > audio.clock() + 6) break;
      if (last.frame.next === finishAt) {
        leg(finishAt); // Prepare the final, silent image as well.
        break;
      }
      const next = leg(last.frame.next, last);
      if (!next) break;
      schedule(next, last.end);
    }
  }

  function position() {
    if (!queue.length) return;
    const now = audio.clock();
    while (queue.length > 1 && queue[1].begin <= now) {
      queue.shift();
      current = queue[0];
      score.enter(current.block);
    }
    // During resume preroll the last drawn position is a lower bound.
    const t = (now - current.begin) / current.duration;
    current.progress = Math.min(1, Math.max(current.progress, t));
    if (now >= current.end && current.frame.next === finishAt) {
      const final = leg(finishAt);
      if (final) {
        current = final;
        stop();
      }
    }
  }

  function stop() {
    generation++;
    running = live = false;
    clearInterval(timer);
    cancelAnimationFrame(animation);
    queue.length = 0;
    audio.hush();
  }

  function refresh() {
    if (!disposed) render(current, running);
  }

  function guard(run) {
    return () => {
      if (disposed) return;
      try {
        run();
      } catch (error) {
        stop();
        onError(error);
      }
    };
  }

  const animate = guard(() => {
    position();
    refresh();
    if (live) animation = requestAnimationFrame(animate);
  });

  const ready = guard(() => {
    const starting = !current;
    if (starting) current = leg(2);
    fill();
    // During playback the animation callback already owns painting. A
    // lookahead reply should not redraw the same frame a second time.
    if (starting || !live) refresh();
  });

  const pause = guard(() => {
    if (!running) return;
    position();
    if (running) stop();
    refresh();
  });

  async function toggle() {
    if (disposed) return;
    if (running) return pause();
    const token = ++generation;
    running = true;
    if (current?.frame.p === finishAt) current = null;
    try {
      const opening = audio.open();
      ready();
      await opening;
      if (disposed || token !== generation) return;
      live = true;
      fill();
      timer = setInterval(guard(fill), 45);
      animate();
    } catch (error) {
      if (token !== generation) return;
      stop();
      onError(error);
    }
  }

  function dispose() {
    disposed = true;
    stop();
    score.dispose();
    audio.close();
    current = null;
  }

  return { ready, toggle, pause, refresh, dispose };
}

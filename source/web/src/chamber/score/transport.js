import { ticksForGap } from '../../domain/score-map.js';
import { dayTicks, finishAt, span } from './predictor.js';
import { anchors, localSeconds, locate } from './time.js';

const day = 86_400;
const preroll = 0.025;
const circular = seconds => seconds - day * Math.round(seconds / day);
export const durationForGap = gap => day * ticksForGap(gap) / dayTicks;

// Read local civil time on entry. Within a block, the live detector's
// crossings alone determine the gaps. No list of pitches or points is stored.
function findLeg(block, seconds) {
  const { base, points, last } = block;
  const { start } = anchors(base);
  let startAt = start;
  for (let i = points.findIndex(p => p >= base); i >= 0 && points[i] <= last; i++) {
    const p = points[i], next = points[i + 1];
    if (!next || next > finishAt) break;
    const end = startAt + durationForGap(next - p);
    if (seconds < end || next > last || next === finishAt)
      return { p, startAt, block };
    startAt = end;
  }
  throw new Error('Missing local time crossing at ' + base);
}

export function createTransport({ score, audio, render, onError, makeFrame, prefetch, wallNow = localSeconds }) {
  let current, target, timer, animation;
  let lead = 0;
  let running = false, live = false, disposed = false, generation = 0;
  const queue = [];
  const history = [];

  function leg(block, p, startAt, previous) {
    const i = block.points.indexOf(p);
    const next = block.points[i + 1];
    if (i < 0 || !next || next > finishAt)
      throw new Error('Missing spectral crossing at ' + p);
    const nominal = durationForGap(next - p);
    const frame = makeFrame(block, p, next, nominal);
    if (!frame) {
      const following = block.points[i + 2];
      if (next <= block.last && next < finishAt && following)
        prefetch?.(block, next, following, durationForGap(following - next));
      return null;
    }
    // Timing and tempo displace shared boundaries. Adjacent changes cancel
    // and both midnights stay pinned to the browser's clock.
    const tempo = 0.6 * (previous?.tempo ?? 0) + 0.4 * frame.phrasing.tempo;
    let shift = 0;
    if (next !== finishAt) {
      const following = block.points[i + 2];
      const adjacent = durationForGap(following ? following - next : 1);
      shift = Math.min(0.2, 0.15 * nominal, 0.15 * adjacent) * tempo + 0.018 * frame.phrasing.timing;
    }
    const start = startAt + (previous?.shift ?? 0);
    const endAt = next === finishAt ? day : startAt + nominal;
    const duration = endAt + shift - start;
    return { block, frame, start, endAt, duration, shift, tempo, progress: 0 };
  }

  function schedule(event, begin) {
    // An already sounding chord resumes at its integrated sample positions.
    // All its voices use the same Web Audio boundary and the same bends.
    const offset = Math.max(0, audio.clock() + preroll - begin);
    const when = begin + offset;
    event.playback = audio.schedule(event.frame, event.duration, when, offset);
    event.when = event.playback?.when ?? when;
    event.begin = begin;
    event.end = begin + event.duration;
    queue.push(event);
  }

  function join() {
    // Keep the selected block stable while the detector runs. A jump in
    // civil time invalidates it, but a slow worker must be allowed to finish.
    const wall = wallNow();
    const now = live ? audio.clock() : performance.now() / 1000;
    if (target && Math.abs(circular(wall - target.wall - (now - target.now))) > 0.25) {
      target = null;
      lead = 0;
    }
    const seconds = wall + (live ? preroll : 0);
    target ??= { base: locate(seconds + lead).base, now, wall };
    if (!target.event) {
      const block = score.at(target.base);
      if (!block) return;
      const { start, end } = anchors(block.base);
      const scanTime = now - target.now;
      const forecast = (seconds + Math.max(0, lead - scanTime)) % day;
      if (circular(forecast - end) >= 0) {
        // The scan spanned a block boundary. Allow for its measured cost
        // if another full scan is needed, especially on slower devices.
        lead = Math.min(60, scanTime);
        target = null;
        return join();
      }
      if (live) score.enter(block);
      target.event = findLeg(block, circular(forecast - start) < 0 ? start : forecast);
      target.requested = now;
    }
    const { block, p, startAt } = target.event;
    const event = leg(block, p, startAt);
    if (!event) return;
    const cost = now - target.requested;
    target = null;
    const elapsed = circular(wall - event.start);
    if (live && elapsed + preroll >= event.duration) {
      // On a cold start, a slow frame can outlive its crossing. Aim the
      // retry far enough ahead to finish it, including the boundary bend.
      lead = Math.min(30, Math.max(0.22, 1.25 * cost));
      return;
    }
    lead = 0;
    if (live) {
      schedule(event, now - elapsed);
      position();
    } else {
      current = event;
      event.seconds = wall;
      event.progress = Math.min(1, Math.max(0, elapsed / event.duration));
    }
  }

  function fill() {
    if (!live) return;
    if (!queue.length) join();
    while (queue.length && queue.length < 8) {
      const last = queue.at(-1);
      if (last.end > audio.clock() + 6) break;
      const midnight = last.frame.next === finishAt;
      const p = midnight ? 2 : last.frame.next;
      // The score retains the audible block and one successor at a time.
      if (last.block !== queue[0].block && (midnight || p > last.block.last)) break;
      let block = last.usingOverlap ? last.block : score.at(p);
      if (!block) {
        // A cold start can leave less than one scan before the boundary.
        // The current replay includes two spans beyond the owned anchors.
        // Use at most one, leaving a full span for the chord and next gap.
        // Pin this choice until its worker replies, even if the next scan
        // finishes in the meantime. Midnight always uses the opening block.
        const { last: edge, points } = last.block;
        const index = points.indexOf(p);
        if (midnight || last.end > audio.clock() + 2.5 || p <= edge || p > edge + span ||
            index < 0 || !(points[index + 1] < finishAt)) break;
        last.usingOverlap = true;
        block = last.block;
      }
      const next = leg(block, p, midnight ? 0 : last.endAt, midnight ? null : last);
      if (!next) break;
      schedule(next, last.end);
    }
  }

  function position() {
    if (!queue.length) {
      if (live && current) current.seconds = wallNow();
      return;
    }
    // The output device can lag well behind the scheduling clock. Promote
    // only the interval at the speakers, never a newly prepared successor.
    const now = audio.heard?.() ?? audio.clock();
    while (queue.length > 1 && queue[1].begin <= now) {
      // Retain only the adjacent traces, never their decoded score blocks.
      history.push(queue.shift().frame.trace);
      if (history.length > 2) history.shift();
      score.enter(queue[0].block);
    }
    current = queue[0];
    const phase = now - current.begin;
    current.progress = Math.min(1, Math.max(0, phase / current.duration));
    current.seconds = (day + current.start + phase) % day;
    // Sample offsets were already integrated by the sampler. A late join
    // therefore starts its meter at zero, with silence during preroll.
    current.elapsed = now - current.when;
  }

  function stop() {
    generation++;
    running = live = false;
    clearInterval(timer);
    cancelAnimationFrame(animation);
    queue.length = history.length = 0;
    target = painted = null;
    lead = 0;
    audio.hush();
  }

  function refresh() {
    if (!disposed) render(current, running, history, queue);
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

  let painted, paintedTime;
  const animate = guard(() => {
    position();
    // Meter time must continue through preroll, release and silent gaps
    // even when the score progress has reached either endpoint.
    if (painted !== current || paintedTime !== current?.seconds) {
      painted = current;
      paintedTime = current?.seconds;
      refresh();
    }
    if (live) animation = requestAnimationFrame(animate);
  });

  const sync = guard(() => {
    if (!live) return;
    position();
    if (queue.length) {
      // Compare circularly across midnight. Rejoin after a clock change,
      // DST transition, suspended tab or worker that fell behind.
      const now = audio.clock();
      const drift = circular(wallNow() - (queue[0].start + now - queue[0].begin));
      if (Math.abs(drift) > 0.25 || now > queue.at(-1).end + 0.25) {
        queue.length = history.length = 0;
        current.playback = null;
        painted = null;
        audio.hush(false);
      }
    }
    fill();
  });

  const ready = guard(() => {
    if (live) return sync();
    if (!current) join();
    refresh();
  });

  const pause = guard(() => {
    if (!running) return;
    position();
    stop();
    refresh();
  });

  async function toggle() {
    if (disposed) return;
    if (running) return pause();
    const token = ++generation;
    running = true;
    try {
      const opening = audio.open();
      // A paused image can stay frozen until Play. Its canceled sources
      // must not be metered while we prepare the new wall-time crossing.
      if (current) current.playback = null;
      refresh();
      await opening;
      if (disposed || token !== generation) return;
      live = true;
      lead = 0;
      target = null;
      timer = setInterval(sync, 45);
      sync();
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

  return { ready, toggle, pause, refresh, sync, dispose };
}

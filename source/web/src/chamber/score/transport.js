import { ticksForGap } from '../../domain/score-map.js';
import { dayTicks, finishAt, span } from './predictor.js';
import { anchors, localSeconds, locate } from './time.js';

const day = 86_400;
const preroll = 0.025;
const clamp = t => Math.min(1, Math.max(0, t));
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
  const requests = [];
  let mode = 'day', rejoining;
  const heard = () => audio.heard?.() ?? audio.clock();
  const camera = () => current ? current.turn + current.progress : 0;

  function leg(block, p, startAt, previous, solo = false) {
    const i = block.points.indexOf(p);
    const next = block.points[i + 1];
    if (i < 0 || !next || (next > finishAt && !(solo && p === finishAt)))
      throw new Error('Missing spectral crossing at ' + p);
    const nominal = durationForGap(next - p);
    const frame = makeFrame(block, p, next, nominal);
    if (!frame) {
      const following = block.points[i + 2];
      if (!solo && next <= block.last && next < finishAt && following)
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
    const endAt = !solo && next === finishAt ? day : startAt + nominal;
    const duration = endAt + shift - start;
    if (!solo) return { block, frame, start, endAt, duration, shift, tempo, progress: 0 };

    // Never mutate the worker cache: day playback still needs the full chord.
    // The terminal crossing uses its measured right neighbor for expression,
    // then the next manual request wraps to the opening prime.
    const voice = frame.voices.find(v => v.prime === p);
    if (!voice) throw new Error('Missing selected prime in spectral frame');
    const voices = [{ ...voice, level: 0.48 * voice.velocity }];
    return {
      block, frame: { ...frame, voices, next: p === finishAt ? 2 : next },
      duration, progress: 0, solo: true,
    };
  }

  function schedule(event, begin) {
    // An already sounding chord resumes at its integrated sample positions.
    // All its voices use the same Web Audio boundary and the same bends.
    const offset = Math.max(0, audio.clock() + preroll - begin);
    const when = begin + offset;
    event.playback = audio.schedule(event.frame, event.duration, when, offset);
    event.when = event.playback?.when ?? when;
    // A piano sample can end before a long prime gap. In single-step
    // mode one turn lasts exactly as long as the scheduled recording.
    const remaining = event.playback?.notes?.[0]?.remaining;
    if (event.solo && remaining > 0) event.duration = offset + remaining;
    event.begin = begin;
    event.end = begin + event.duration;
    // Lookahead advances the camera only when this event reaches output.
    // A seek or mid-note resume preserves the last displayed position.
    const last = queue.at(-1);
    const initial = event.solo ? offset : heard() - begin;
    event.turn = last ? last.turn + 1 : camera() - clamp(initial / event.duration);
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
      event.seconds = wall;
      event.progress = clamp(elapsed / event.duration);
      event.turn = current ? camera() - event.progress : 0;
      current = event;
    }
    rejoining?.resolve({ mode, running, prime: p, next: event.frame.next });
    rejoining = null;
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
      if (live && current && mode === 'day') current.seconds = wallNow();
      return;
    }
    // The output device can lag well behind the scheduling clock. Promote
    // only the interval at the speakers, never a newly prepared successor.
    const now = heard();
    while (queue.length > 1 && queue[1].begin <= now) {
      // Retain only the adjacent traces, never their decoded score blocks.
      history.push(queue.shift().frame.trace);
      if (history.length > 2) history.shift();
      if (mode === 'day' && !requests.length) score.enter(queue[0].block);
    }
    current = queue[0];
    const phase = current.solo
      ? Math.min(current.duration, Math.max(now, current.when) - current.begin)
      : now - current.begin;
    current.progress = clamp(phase / current.duration);
    current.seconds = (day + current.start + phase) % day;
    // Sample offsets were already integrated by the sampler. A late join
    // therefore starts its meter at zero, with silence during preroll.
    current.elapsed = now - current.when;
  }

  function cancelRequests() {
    const error = new DOMException('Prime selection cancelled', 'AbortError');
    for (const request of requests.splice(0)) request.reject(error);
    rejoining?.reject(error);
    rejoining = null;
  }

  function startSolo(event) {
    const now = audio.clock();
    const begin = Math.max(now + preroll, queue.at(-1)?.end ?? 0);
    event.start = wallNow() + begin - now;
    schedule(event, begin);
    if (queue.length === 1) position();
  }

  function prepareSteps() {
    // Keep requests in order across scans. An invalid candidate never
    // cancels the queued day or changes what the user hears.
    while (requests.length && (mode === 'day' || queue.length < 8)) {
      const request = requests[0];
      const last = mode === 'step' ? queue.at(-1) ?? current : current;
      const p = request.p ??= last?.frame.next ?? 2;
      const block = score.at(p);
      if (!block) return;
      if (!block.points.includes(p)) {
        requests.shift().reject(new RangeError('No spectral crossing at ' + p));
        continue;
      }
      const event = leg(block, p, 0, null, true);
      if (!event) return;
      if (mode === 'day') {
        rejoining?.reject(new DOMException('Day rejoin cancelled', 'AbortError'));
        rejoining = null;
        mode = 'step';
        target = null;
        // Finish the audible chord and anything already inside the
        // output buffer. Cancel only attacks the device can still replace.
        const deadline = live ? audio.clock() + preroll : 0;
        const cut = queue.findIndex((event, i) => i > 0 && event.when >= deadline);
        if (cut >= 0) {
          audio.cancelFrom(queue[cut].when);
          queue.length = cut;
        }
      }
      if (live) startSolo(event);
      else {
        event.turn = camera();
        current = event;
      }
      requests.shift().resolve({ mode, running, prime: p, next: event.frame.next, turn: event.turn });
    }
  }

  function requestStep(p) {
    if (disposed) return Promise.reject(new Error('Player closed'));
    if (requests.length >= 8) return Promise.reject(new RangeError('Prime queue full'));
    return new Promise((resolve, reject) => {
      requests.push({ p, resolve, reject });
      ready();
    });
  }

  function selectPrime(p) {
    if (!Number.isInteger(p) || p < 2 || p > finishAt)
      return Promise.reject(new RangeError('Invalid score anchor'));
    return requestStep(p);
  }

  function followDay() {
    if (disposed) return Promise.reject(new Error('Player closed'));
    cancelRequests();
    if (mode === 'day') return Promise.resolve({ mode, running });
    position();
    mode = 'day';
    target = null;
    lead = 0;
    queue.length = 0;
    if (live) audio.hush(false);
    if (current) current.playback = null;
    return new Promise((resolve, reject) => {
      rejoining = { resolve, reject };
      ready();
    });
  }

  function stop() {
    cancelRequests();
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
    if (requests.length) prepareSteps();
    if (mode === 'step' || requests.length) return;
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
    if (!running) {
      if (requests.length) prepareSteps();
      if (mode === 'day' && !requests.length && (!current || rejoining)) join();
    }
    refresh();
  });

  const pause = guard(() => {
    if (!running) return cancelRequests();
    position();
    // If we pause during the handover, cue the first requested solo rather
    // than replaying an old day chord on the next gesture.
    if (mode === 'step' && !current?.solo) {
      const cue = queue.find(event => event.solo);
      if (cue) current = { ...cue, turn: camera(), playback: null, when: null };
    }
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
      if (mode === 'step' && current?.progress < 1) {
        const event = { ...current };
        event.start = wallNow() - event.progress * event.duration;
        schedule(event, audio.clock() - event.progress * event.duration + preroll);
      }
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
    if (disposed) return;
    disposed = true;
    stop();
    score.dispose();
    audio.close();
    current = null;
  }

  return {
    ready, toggle, pause, refresh, sync, dispose,
    selectPrime, nextPrime: () => requestStep(), followDay,
    get mode() { return mode; },
  };
}

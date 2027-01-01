import { fluidStep } from './dynamics.js';

// CPU time and the first free rAF after a submission are independent lower
// bounds on the available slot. The latter includes browser backpressure.
// Keep whole refresh intervals. The half-tick tolerance rounds a timestamp
// to its closest refresh, so e.g. 16.6 and 16.7 ms both count as one tick.
const fallback = {
  budget: (period, work, lag) => period * Math.max(1, Math.ceil(work / period), Math.round(lag / period)),
  due: (elapsed, period, budget, force, busy) => force || (!busy && elapsed + period / 2 >= budget),
};

// Tiny standalone WASM module, assembled directly so the offline export
// needs neither a fetch nor a compiler. All lengths/indices fit one LEB byte.
// The gate also takes i32 flags for forced updates and a busy GPU.
function compile() {
  const i32 = 0x7f, f64 = 0x7c, end = 0x0b;
  const eqz = 0x45, and = 0x71, or = 0x72;
  const ge = 0x66, ceil = 0x9b, floor = 0x9c, add = 0xa0, mul = 0xa2, div = 0xa3, max = 0xa5;
  const get = i => [0x20, i], number = n => [0x41, n, 0xb8]; // i32.const, f64.convert_i32_u
  const sized = (...bytes) => [bytes.length, ...bytes];
  const type = (result, ...flags) => [0x60, 3 + flags.length, f64, f64, f64, ...flags, 1, result];
  const expose = (name, index) => [...sized(...Array.from(name, ch => ch.charCodeAt(0))), 0, index];
  // budget(P, work, lag) = P * max(1, ceil(work / P), round(lag / P)).
  const budget = sized(0, ...get(0), ...number(1),
    ...get(1), ...get(0), div, ceil, max,
    ...get(2), ...get(0), div, ...number(1), ...number(2), div, add, floor, max, mul, end);
  // due(elapsed, P, budget, force, busy) = force || (!busy && elapsed + P / 2 >= budget).
  const due = sized(0, ...get(3), ...get(4), eqz,
    ...get(0), ...get(1), ...number(2), div, add, ...get(2), ge, and, or, end);
  const bytes = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0,
    1, ...sized(2, ...type(f64), ...type(i32, i32, i32)),
    3, ...sized(2, 0, 1),
    7, ...sized(2, ...expose('budget', 0), ...expose('due', 1)),
    10, ...sized(2, ...budget, ...due));
  try {
    return new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
  } catch {
    // A restricted WebView may disable synchronous WASM compilation.
    return fallback;
  }
}

function history(capacity) {
  const ring = new Float64Array(capacity), sorted = new Float64Array(capacity);
  let count = 0, next = 0;
  return {
    push(value) {
      ring[next] = value;
      next = (next + 1) % capacity;
      count = Math.min(count + 1, capacity);
      sorted.set(ring);
      sorted.subarray(0, count).sort();
    },
    get count() { return count; },
    get(q) { return sorted[Math.floor((count - 1) * q)]; },
    // Estimate the fast cluster of callbacks. A solitary early callback
    // or a handful of missed refreshes should not change the panel rate.
    period() {
      const center = this.get(0.25);
      let sum = 0, n = 0;
      for (let i = 0; i < count; i++) {
        if (Math.abs(sorted[i] - center) <= center / 4) { sum += sorted[i]; n++; }
      }
      return sum / n;
    },
    clear() { count = next = 0; },
  };
}

// The browser exposes presentation opportunities, not panel telemetry.
// Track every callback, including rejected ones. Measure work only for
// submitted frames, never the deliberate gaps inserted by this controller.
export function createCadence() {
  const calibrationFrames = 6;
  const kernel = compile(), refresh = history(32), work = history(16), delay = history(16);
  const spans = new Float64Array(16);
  let index, samples, windowMs;
  let last, submitted, cost, period, budget, stride, recording, pending, pipelined, deadline;

  function reset() {
    refresh.clear();
    work.clear();
    delay.clear();
    last = submitted = cost = deadline = undefined;
    spans.fill(0);
    index = samples = windowMs = 0;
    period = budget = 1000 * fluidStep; // Bootstrap only, until rAF reports intervals.
    stride = 1;
    pipelined = pending = recording = false;
  }
  reset();

  function accept(time, force = false, gpuBusy = false, parallel = false) {
    if (!Number.isFinite(time)) return false;
    if (time < last) reset();
    if (!parallel) deadline = undefined;
    pipelined = parallel;
    const dt = time - last;
    last = time;
    // At startup, a busy callback can mask two or more refreshes.
    // Leave one slot free to observe an unblocked interval. No second
    // timer, polling loop or GPU workload is needed for calibration.
    const probe = !pipelined && !refresh.count && dt > 0 && cost > dt / 2;
    if (dt > 0) {
      if (cost !== undefined) work.push(cost);
      // The first callback whose fence is clear bounds GPU latency.
      // Early voluntary drops do not extend this measurement. A forced
      // submission while still busy missed at least one more slot.
      if (pending && (!gpuBusy || force)) {
        delay.push(time - submitted + (gpuBusy ? period : 0));
        pending = false;
      }
      // A synchronous paint that overran the next refresh is a load
      // sample, not evidence that the monitor suddenly slowed down.
      if (!probe && (cost === undefined || cost < period || dt < period * 1.5)) {
        refresh.push(dt);
        period = refresh.period();
      }
      if (work.count >= calibrationFrames) {
        // React to sustained overload (upper quartile). Recover only when
        // the higher percentile also fits, avoiding oscillation near a limit.
        // Subtract only the rounding uncertainty of a timestamp
        // difference so exact multiples never gain an extra slot.
        const epsilon = 4 * Number.EPSILON * Math.max(Math.abs(time), period);
        const target = q => kernel.budget(period, work.get(q) - epsilon, delay.get(q));
        const requested = target(0.75);
        if (requested >= stride * period || target(0.95) <= requested)
          stride = Math.round(requested / period);
      }
    }
    // Repeated callbacks may share a quantized timestamp. Never erase
    // the previous real submission before the clock has advanced.
    if (dt > 0) cost = undefined;
    // In parallel mode the bounded worker queue and the oldest GPU fence
    // directly signal capacity. A single late result need not lock a 60 Hz
    // display to 30 Hz while other frames are already ready to present.
    budget = pipelined ? Math.max(period, 1000 * fluidStep) : stride * period;
    // Forced controls and redraws at a frozen clock still need a paint.
    // Never bank missed frames or issue several submissions to catch up.
    // Carry the fractional display slot on panels such as 90 or 144 Hz.
    // Discard the phase when a blocked frame misses its whole slot.
    const elapsed = submitted === undefined || dt === 0 ? budget :
      deadline === undefined ? time - submitted : time - deadline + budget;
    const draw = !!kernel.due(elapsed, period, probe ? dt + period : budget, !!force, !!gpuBusy);
    recording = draw && time !== submitted;
    if (recording) {
      if (pipelined && period < 0.95 * budget) {
        const onTime = Math.abs(time - deadline) <= period / 2 + 0.15;
        deadline = (onTime ? deadline : time) + budget;
      } else deadline = undefined;
      pending = false;
      if (time > submitted) {
        const span = time - submitted;
        windowMs += span - spans[index];
        spans[index] = span;
        index = (index + 1) % spans.length;
        samples = Math.min(samples + 1, spans.length);
      }
      submitted = time;
    }
    return draw;
  }

  function finish(elapsed) {
    if (recording && Number.isFinite(elapsed) && elapsed >= 0) {
      cost = elapsed;
      pending = true;
    }
    recording = false;
  }

  return {
    accept, finish, reset,
    get pipelined() { return pipelined; },
    get wasm() { return kernel !== fallback; },
    get calibration() {
      return refresh.count ? Math.min(samples, work.count, calibrationFrames) / calibrationFrames : 0;
    },
    get ready() { return this.calibration === 1; },
    get delivered() { return windowMs > 0 ? 1000 * samples / windowMs : 0; },
    get windowMs() { return windowMs; },
    get hz() { return 1000 / period; },
    get fps() { return 1000 / budget; },
    get budget() { return budget; },
    get load() { return work.count ? work.get(0.75) / budget : 0; },
  };
}

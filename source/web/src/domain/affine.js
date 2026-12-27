import { zariski } from './zariski.js';

export const userBands = Object.freeze({ x: 0, y: 1, pressure: 2, seek: 3 });
export const builtInCount = Object.keys(userBands).length;
export const handleNames = Object.freeze(['low', 'high', 'r1', 'h1', 'r2', 'h2']);
const pitches = 21;
const area = 0.15 * (1.19 * 1.555 + 0.845 * 1.935);
// Validate before Wasm converts non-integers and wraps large values to i32.
const unsigned = (value) => Number.isInteger(value) && value >= 0 && value <= 0xffff_ffff;
function precision(bits) {
  if (!Number.isInteger(bits) || bits < 6 || bits > 19) throw new RangeError('Invalid ordinate precision');
  return bits;
}

export async function compileAffine(signal) {
  const response = await fetch('/affine.wasm', { mode: 'same-origin', signal });
  if (!response.ok) throw new Error('Could not load affine.wasm');
  return WebAssembly.compileStreaming(response);
}

// One isolated instance per stage or worker. Any operation which allocates
// can grow memory, so obtain views after the call and copy outgoing frames.
export function createAffine(module, { userCount = builtInCount } = {}) {
  const wasm = new WebAssembly.Instance(module).exports;
  const { memory } = wasm;
  // Initialize the staging buffers before taking views of linear memory.
  const scratchOffset = wasm.scratch_ptr();
  let length = 0;
  let initialized = false;
  function reserveInputs(count) {
    if (!unsigned(count) || !wasm.reserve_users(count)) throw new RangeError('Invalid input count');
  }
  reserveInputs(userCount);
  function begin(parts, size) {
    if (!unsigned(parts) || !unsigned(size) || !wasm.decoder_init(parts, size))
      throw new RangeError('Invalid zero bank size');
  }
  function feed(part, chunk) {
    if (!unsigned(part)) throw new RangeError('Invalid part index');
    const scratch = new Uint8Array(memory.buffer, scratchOffset, wasm.scratch_len());
    for (let i = 0; i < chunk.length; i += scratch.length) {
      const slice = chunk.subarray(i, i + scratch.length);
      scratch.set(slice);
      if (!wasm.decoder_feed(part, slice.length)) throw new Error('Invalid zero deltas');
    }
  }
  function finish() {
    initialized = false;
    length = wasm.decoder_finish();
    if (!length) throw new Error('Incomplete zero bank');
    return ordinates();
  }
  function ordinates() {
    return new Float64Array(memory.buffer, wasm.ordinates_ptr(), length);
  }
  // Offline detector crossings can include composites on synthetic input.
  // The topology API independently checks the labels in its own window.
  function loadScore(samples, cuts, apertures) {
    if (cuts.length !== samples.length || !wasm.score_init(samples.length))
      throw new RangeError('Invalid spectral window');
    new Int16Array(memory.buffer, wasm.samples_ptr(), samples.length).set(samples);
    new Uint8Array(memory.buffer, wasm.cuts_ptr(), cuts.length).set(cuts);
    if (apertures !== undefined) {
      if (apertures.length !== 2 * samples.length) throw new RangeError('Invalid aperture table');
      new Uint8Array(memory.buffer, wasm.apertures_ptr(), apertures.length).set(apertures);
    }
    const size = wasm.closed_points();
    if (size < 0) throw new RangeError('Invalid spectral cutoff');
    return new Uint32Array(memory.buffer, wasm.points_ptr(), size).slice();
  }
  function next(x) {
    if (!unsigned(x)) return null;
    const stable = wasm.next_point(x);
    const selected = wasm.selected_point(x);
    if (!selected || !stable) return null;
    return {
      target: stable >>> 8,
      stableTier: stable & 255,
      predicted: selected >>> 8,
      tier: selected & 255,
    };
  }
  function initializeScan(notes, height, workerBank) {
    // Only the worker needs a copy. The stage scans the decoder's own vector.
    if (workerBank) {
      if (!wasm.reserve_ordinates(workerBank.length)) throw new RangeError('Invalid ordinate count');
      length = workerBank.length;
      ordinates().set(workerBank);
    }
    if (notes.length !== pitches) throw new RangeError('Invalid pitch count');
    new Float64Array(memory.buffer, wasm.labels_ptr(), pitches).set(notes);
    initialized = wasm.scan_init(height, area) === 1;
    if (!initialized) throw new Error('Invalid spectral input');
  }
  function result() {
    return {
      count: wasm.result_count(),
      offset: wasm.result_offset(),
      energy: new Float64Array(memory.buffer, wasm.energy_ptr(), pitches).slice(),
      lead: wasm.scan_lead(),
      packed: new Uint8Array(memory.buffer, wasm.result_ptr(), wasm.result_len()).slice(),
    };
  }
  function sample(x, shape) {
    const handles = handleNames.map((key) => shape[key]);
    const bits = precision(shape.bits ?? 19);
    if (!Number.isFinite(x) || !handles.every(Number.isFinite)) throw new RangeError('Invalid Bézier input');
    new Float64Array(memory.buffer, wasm.labels_ptr(), handles.length).set(handles);
    if (!wasm.scan_sample_bits(x, bits)) throw new RangeError('Invalid Bézier window');
    const samples = new Float64Array(memory.buffer, wasm.knots_ptr(), wasm.knots_len()).slice();
    return { ...result(), samples };
  }
  function preview(x, count, high, bits = 19) {
    if (!unsigned(x) || !unsigned(count) || !wasm.scan_preview_bits(x, count, high, precision(bits)))
      throw new RangeError('Invalid preview');
    return result();
  }
  // A fresh probe needs no cached crossing. null yields for another block.
  function probe(anchor, last, high, bits = 19) {
    if (!unsigned(anchor) || !unsigned(last) || !wasm.crossing_start_bits(anchor, last, high, precision(bits)))
      throw new RangeError('Invalid spectral search');
    return advanceProbe();
  }
  function advanceProbe() {
    const cell = wasm.crossing_step();
    if (cell < -1) throw new RangeError('No spectral search in progress');
    return cell < 0 ? null : cell;
  }
  function start(x, count, high) {
    if (!unsigned(x) || !unsigned(count) || !wasm.scan_start(x, count, high))
      throw new RangeError('Invalid aperture');
  }
  function step() {
    const status = wasm.scan_step();
    if (status < 0) throw new Error('Invalid spectral scan');
    return status === 1;
  }
  function stageFrame(offset, count, packed) {
    if (!unsigned(offset) || !unsigned(count) || !(packed instanceof Uint8Array))
      throw new RangeError('Invalid band frame');
    if (packed.length > wasm.scratch_len()) throw new RangeError('Oversized band frame');
    new Uint8Array(memory.buffer, scratchOffset, packed.length).set(packed);
  }
  function select({ offset = 0, count, packed }) {
    stageFrame(offset, count, packed);
    if (!wasm.select_frame(offset, count, packed.length)) throw new RangeError('Invalid band address');
  }
  function user(channel, value) {
    if (
      !unsigned(channel) ||
      (value !== null && !Number.isFinite(value)) ||
      !wasm.input_set(channel, value !== null, value ?? 0)
    )
      throw new RangeError('Invalid user input');
    return value === null ? null : wasm.input_read(channel);
  }
  function idle() {
    select({ count: 0, packed: new Uint8Array() });
  }
  function read(channel) {
    if (!unsigned(channel)) return null;
    const value = wasm.input_read(channel);
    return Number.isFinite(value) ? value : null;
  }
  function rank(band) {
    if (!unsigned(band) || band >= pitches) return 0;
    const address = wasm.source_address(band);
    return address === 0 ? 0 : wasm.active_offset() + address - wasm.user_count();
  }
  function snapshot() {
    const userCount = wasm.user_count();
    const packedBits = wasm.capture();
    const values = new Float64Array(memory.buffer, wasm.labels_ptr(), userCount);
    const userValues = Array.from(values, (v) => (Number.isNaN(v) ? null : v));
    const activity = new Uint32Array(Math.ceil((pitches + userCount) / 32));
    for (let i = 0; i < pitches + userCount; i++) {
      if (wasm.source_address(i)) activity[i >>> 5] |= 1 << (i & 31);
    }
    return {
      version: 2,
      zeroCount: wasm.active_count(),
      zeroOffset: wasm.active_offset(),
      userCount,
      userValues,
      wordBits: wasm.word_bits(),
      packedBits,
      // Keep the low word for clients reading the four built-in controls.
      activeBands: activity[0],
      activity,
      packed: new Uint8Array(memory.buffer, wasm.active_ptr(), Math.ceil(packedBits / 8)).slice(),
    };
  }
  // A snapshot is structured-cloneable. Its decoder must have the same
  // immutable ordinate bank and pitch boundaries as the encoder.
  function restore(state) {
    const { zeroOffset, zeroCount, userCount, userValues, packed, packedBits } = state;
    if (
      state.version !== 2 ||
      !unsigned(userCount) ||
      userCount > wasm.labels_len() ||
      !Array.isArray(userValues) ||
      userValues.length !== userCount ||
      !unsigned(packedBits) ||
      state.wordBits !== Math.ceil(Math.log2(zeroCount + userCount + 1))
    )
      throw new RangeError('Invalid input snapshot');
    stageFrame(zeroOffset, zeroCount, packed);
    const values = new Float64Array(memory.buffer, wasm.labels_ptr(), userCount);
    for (let i = 0; i < userCount; i++) {
      const v = userValues[i];
      if (v !== null && !Number.isFinite(v)) throw new RangeError('Invalid control value');
      values[i] = v ?? NaN;
    }
    if (!wasm.restore(zeroOffset, zeroCount, packed.length, userCount, packedBits))
      throw new RangeError('Inconsistent selection or control flags');
  }
  return {
    module,
    ...zariski(wasm),
    begin,
    feed,
    finish,
    ordinates,
    loadScore,
    next,
    passes: (x) => unsigned(x) && wasm.detected(x) === 1,
    initializeScan,
    sample,
    probe,
    advanceProbe,
    get initialized() {
      return initialized;
    },
    preview,
    start,
    step,
    result,
    score: () => wasm.scan_score(),
    apertureScore: () => wasm.aperture_score(),
    select,
    idle,
    reserveInputs,
    user,
    read,
    rank,
    snapshot,
    restore,
  };
}

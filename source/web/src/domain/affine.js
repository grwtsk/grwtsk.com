import { zariski } from './zariski.js';

export const userBands = Object.freeze({ x: 0, y: 1, pressure: 2, seek: 3 });
const controls = Object.keys(userBands).length;
const pitches = 21;
const area = 0.15 * (1.19 * 1.555 + 0.845 * 1.935);
// Validate before Wasm converts non-integers and wraps large values to i32.
const unsigned = (value) => Number.isInteger(value) && value >= 0 && value <= 0xffff_ffff;

export async function compileAffine(signal) {
  const response = await fetch('/affine.wasm', { mode: 'same-origin', signal });
  if (!response.ok) throw new Error('Could not load affine.wasm');
  return WebAssembly.compileStreaming(response);
}

// One isolated instance per stage or worker. Any operation which allocates
// can grow memory, so obtain views after the call and copy outgoing frames.
export function createAffine(module) {
  const wasm = new WebAssembly.Instance(module).exports;
  const { memory } = wasm;
  // Initialize the staging buffers before taking views of linear memory.
  const scratchOffset = wasm.scratch_ptr();
  let length = 0;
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
    length = wasm.decoder_finish();
    if (!length) throw new Error('Incomplete zero bank');
    return ordinates();
  }
  function ordinates() {
    return new Float64Array(memory.buffer, wasm.ordinates_ptr(), length);
  }
  function loadScore(samples, cuts) {
    if (cuts.length !== samples.length || !wasm.score_init(samples.length))
      throw new RangeError('Invalid spectral window');
    new Int16Array(memory.buffer, wasm.samples_ptr(), samples.length).set(samples);
    new Uint8Array(memory.buffer, wasm.cuts_ptr(), cuts.length).set(cuts);
    const size = wasm.closed_points();
    if (size < 0) throw new RangeError('Invalid spectral cutoff');
    return new Uint32Array(memory.buffer, wasm.points_ptr(), size).slice();
  }
  function next(x) {
    if (!unsigned(x)) return null;
    const result = wasm.next_point(x);
    return result ? { target: result >>> 8, tier: result & 255 } : null;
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
    if (!wasm.scan_init(height, area)) throw new Error('Invalid spectral input');
  }
  function result() {
    return {
      count: wasm.result_count(),
      energy: new Float64Array(memory.buffer, wasm.energy_ptr(), pitches).slice(),
      lead: wasm.scan_lead(),
      packed: new Uint8Array(memory.buffer, wasm.result_ptr(), wasm.result_len()).slice(),
    };
  }
  function preview(x, count, high) {
    if (!unsigned(x) || !unsigned(count) || !wasm.scan_preview(x, count, high))
      throw new RangeError('Invalid preview');
    return result();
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
  function select({ count, packed }) {
    if (!unsigned(count) || !(packed instanceof Uint8Array)) throw new RangeError('Invalid band frame');
    if (packed.length > wasm.scratch_len()) throw new RangeError('Oversized band frame');
    new Uint8Array(memory.buffer, scratchOffset, packed.length).set(packed);
    if (!wasm.select_frame(count, packed.length)) throw new RangeError('Invalid band address');
  }
  function user(channel, value) {
    if (
      !unsigned(channel) ||
      channel >= controls ||
      (value !== null && !Number.isFinite(value)) ||
      !wasm.input_set(channel, value !== null, value ?? 0)
    )
      throw new RangeError('Invalid user input');
    return value === null ? null : wasm.input_read(channel);
  }
  function idle() {
    const bytes = Math.ceil(((pitches + controls) * wasm.word_bits(0)) / 8);
    select({ count: 0, packed: new Uint8Array(bytes) });
  }
  function read(channel) {
    if (!unsigned(channel) || channel >= controls) return null;
    const value = wasm.input_read(channel);
    return Number.isFinite(value) ? value : null;
  }
  function rank(band) {
    if (!unsigned(band) || band >= pitches) return 0;
    return Math.max(0, wasm.source_address(band) - controls);
  }
  function snapshot() {
    const zeroCount = wasm.active_count();
    return {
      zeroCount,
      userCount: controls,
      wordBits: wasm.word_bits(zeroCount),
      activeBands: wasm.activity(),
      packed: new Uint8Array(memory.buffer, wasm.active_ptr(), wasm.active_len()).slice(),
    };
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
    preview,
    start,
    step,
    result,
    score: () => wasm.scan_score(),
    select,
    idle,
    user,
    read,
    rank,
    snapshot,
  };
}

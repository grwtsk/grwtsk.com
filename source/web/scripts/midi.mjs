// Offline Standard MIDI File reader. Merge tracks in ticks before applying
// tempo changes so simultaneous attacks form a single velocity-weighted chord.
function trackEvents(track, events) {
  let offset = 0, tick = 0, running = 0;

  function byte() {
    if (offset >= track.length) throw new Error('Truncated MIDI event');
    return track[offset++];
  }

  function data() {
    const value = byte();
    if (value >= 0x80) throw new Error('Invalid MIDI data byte');
    return value;
  }

  function variable() {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      const b = byte();
      value = value * 128 + (b & 0x7f);
      if (b < 0x80) return value;
    }
    throw new Error('Invalid MIDI variable length');
  }

  function event() {
    if (!events.has(tick)) events.set(tick, {});
    return events.get(tick);
  }

  while (offset < track.length) {
    tick += variable();
    if (!Number.isSafeInteger(tick)) throw new Error('MIDI tick overflow');
    if (track[offset] >= 0x80) running = byte();
    if (!running) throw new Error('Missing MIDI status');
    if (running < 0xf0) {
      const type = running >> 4;
      const key = data();
      if (type === 0xc || type === 0xd) continue;
      const velocity = data();
      if (type === 0x9 && (running & 15) !== 9 && velocity > 0) {
        const chord = event().velocities ??= new Map();
        chord.set(key, (chord.get(key) ?? 0) + velocity);
      }
      continue;
    }

    const status = running;
    running = 0; // Meta and SysEx events cancel running status.
    if (![0xff, 0xf0, 0xf7].includes(status)) throw new Error('Unsupported MIDI status');
    const meta = status === 0xff ? data() : null;
    const length = variable();
    if (offset + length > track.length) throw new Error('Truncated MIDI payload');
    if (meta === 0x2f) {
      if (length || offset !== track.length) throw new Error('Invalid MIDI track end');
      return;
    }
    if (meta === 0x51) {
      if (length !== 3) throw new Error('Invalid MIDI tempo length');
      const tempo = track.readUIntBE(offset, 3);
      if (!tempo) throw new Error('Invalid MIDI tempo');
      event().tempo = tempo;
    }
    offset += length;
  }
  throw new Error('Missing MIDI track end');
}

export function midiOnsets(buffer) {
  let offset = 0;
  function chunk() {
    if (offset + 8 > buffer.length) throw new Error('Truncated MIDI chunk header');
    const type = buffer.toString('latin1', offset, offset + 4);
    const length = buffer.readUInt32BE(offset + 4);
    offset += 8;
    if (offset + length > buffer.length) throw new Error('Truncated MIDI chunk');
    const bytes = buffer.subarray(offset, offset + length);
    offset += length;
    return { type, bytes };
  }

  const { type, bytes } = chunk();
  if (type !== 'MThd' || bytes.length < 6) throw new Error('Invalid MIDI header');
  const format = bytes.readUInt16BE(0);
  const count = bytes.readUInt16BE(2);
  const division = bytes.readUInt16BE(4);
  if (format > 1 || !count || (!format && count !== 1)) throw new Error('Expected MIDI type 0 or 1');
  if (!division || division >= 0x8000) throw new Error('Expected metrical MIDI division');

  const events = new Map();
  let tracks = 0;
  while (offset < buffer.length) {
    const { type, bytes } = chunk();
    if (type !== 'MTrk') continue;
    trackEvents(bytes, events);
    tracks++;
  }
  if (tracks !== count) throw new Error('Incorrect MIDI track count');

  const onsets = [];
  let previous = 0, tempo = 500_000, seconds = 0;
  for (const [tick, event] of [...events].sort(([a], [b]) => a - b)) {
    seconds += (tick - previous) * tempo / (division * 1e6);
    previous = tick;
    tempo = event.tempo ?? tempo;
    if (event.velocities) onsets.push({ seconds, velocities: event.velocities });
  }
  return onsets;
}

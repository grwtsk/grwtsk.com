const envelopes = new WeakMap();

// Measure the recording once, before Web Audio acquires its sample data.
// Average channel power in 12.5 ms windows so opposite stereo phases add.
export function measure(buffer) {
  if (envelopes.has(buffer)) return envelopes.get(buffer);
  const { length, sampleRate, numberOfChannels } = buffer;
  const width = Math.max(1, Math.round(sampleRate / 80));
  const power = new Float32Array(Math.ceil(length / width));
  for (let channel = 0; channel < numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let i = 0; i < power.length; i++) {
      const first = i * width, end = Math.min(first + width, length);
      let energy = 0;
      for (let j = first; j < end; j++) energy += samples[j] * samples[j];
      power[i] += energy / ((end - first) * numberOfChannels);
    }
  }
  const meter = { power, rate: sampleRate / width, duration: length / sampleRate };
  envelopes.set(buffer, meter);
  return meter;
}

function energyAt({ power, rate, duration }, position) {
  if (position < 0 || position >= duration) return 0;
  // Each mean square is located at its window's center.
  const x = Math.max(0, position * rate - 0.5);
  const i = Math.floor(x);
  if (i >= power.length - 1) return power.at(-1);
  return power[i] + (power[i + 1] - power[i]) * (x - i);
}

// Elapsed time starts at the scheduled audio onset, including after a seek.
// Use the exact playback-rate ramps, sample offsets and fades of those notes.
export function keyLevels(notes, elapsed) {
  const levels = new Float64Array(88);
  if (!(elapsed > 0)) return levels;
  for (const note of notes) {
    const { remaining, attack, release, level, meter } = note;
    if (elapsed >= remaining || !level) continue;
    const rise = Math.min(attack, remaining / 3);
    const hold = Math.max(rise, remaining - release);
    const gain = level * (elapsed < rise ? elapsed / rise :
      elapsed > hold ? (remaining - elapsed) / (remaining - hold) : 1);

    // The trapezoid integral is exact for Web Audio's linear rate ramps.
    let position = note.sampleOffset ?? note.offset;
    let rate = note.rate, time = 0;
    for (const bend of note.bends) {
      const end = Math.min(elapsed, bend.time);
      const next = rate + (bend.rate - rate) * (end - time) / (bend.time - time);
      position += (end - time) * (rate + next) / 2;
      rate = next;
      time = end;
      if (time >= elapsed) break;
    }
    position += (elapsed - time) * rate;
    const energy = gain * gain * (meter ? energyAt(meter, position) : 1);

    // Split fractional pitches across adjacent keys on the circular dial.
    const key = note.root - 21 + 12 * Math.log2(rate);
    const left = Math.floor(key), fraction = key - left;
    const i = ((left % 88) + 88) % 88;
    levels[i] += energy * (1 - fraction);
    levels[(i + 1) % 88] += energy * fraction;
  }
  return levels;
}

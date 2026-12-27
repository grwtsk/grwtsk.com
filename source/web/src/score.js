import { selectState } from './k-theory/selection.js';

export function score({ bpm = 72, ...options }) {
  return midiScore(selectState(options), bpm);
}

// A many-to-one output map. The source class and ordered weights stay intact.
export function midiScore({ precision, limit, count, frames }, bpm = 72) {
  if (!Number.isInteger(bpm) || bpm < 30 || bpm > 240)
    throw new RangeError('bpm must be an integer from 30 to 240');
  const chords = frames.map(({ heights, weights, value }) => {
    const keys = new Map();
    for (const { p, weight } of weights) {
      const note = 21 + p % 88;
      if (!keys.has(note)) keys.set(note, { note, primes: [], velocity: Math.round(55 + 30 * Number(weight)) });
      const key = keys.get(note);
      key.primes.push(p);
      if (key.primes.length > 1) key.velocity = Math.min(127, key.velocity + 12);
    }
    const collisions = value.length - keys.size;
    return {
      heights: [...heights], primes: weights.map(x => x.p), keys: [...keys.values()], collisions,
      expression: Math.min(127, 91 + 6 * collisions), gate: Math.min(95, 65 + 5 * collisions),
    };
  });
  return { bpm, precision, limit, count, chords };
}

export function messages(c,on) {
  return on ? [[176,11,c.expression],...c.keys.map(k=>[144,k.note,k.velocity])]
            : c.keys.map(k=>[128,k.note,0])
}

export function midi({bpm,chords}) {
  const tempo=Math.round(60000000/bpm)
  const track=[0,255,81,3,tempo>>16,tempo>>8,tempo]
  let delay=0
  for(const c of chords) {
    for(const on of [true,false]) {
      for(const msg of messages(c,on)) {
        track.push(delay,...msg)
        delay=0
      }
      delay=on?c.gate:100-c.gate
    }
  }
  track.push(delay,176,11,127,0,255,47,0)
  const n=track.length
  return Uint8Array.from([77,84,104,100,0,0,0,6,0,0,0,1,0,100,
    77,84,114,107,n>>>24,n>>>16,n>>>8,n,...track])
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { createInterplay } from '../src/chamber/audio/interplay.js';
import { createSynth } from '../src/chamber/audio/voices.js';
import { timeGap } from '../src/chamber/score/timing.js';

const low = { level: 0.35, brightness: 0.16, texture: 0, onset: 0 };
const high = { ...low, brightness: 0.83 };

function instrument() {
  function param() {
    return {
      setTargetAtTime(value, now, glide) {
        assert.ok(Number.isFinite(value) && glide > 0);
        this.value = value;
      },
    };
  }
  const chamber = {
    time: { running: true, blend: (a, b, f) => a + f * (b - a), motion: {} },
    windowProfile: {
      curveZeros: [1, 2],
      tau: 2 * Math.PI,
      clamp: (x, lo, hi) => Math.max(lo, Math.min(x, hi)),
    },
    ink: { pi: Math.PI, angle: () => 0 },
    crests: { cursor: 2 },
    exchange: { data: [] },
    spatial: { space: { drums: {}, answer: {}, lead: {}, answer2: {}, bands: [] } },
    beats: { field: () => 0, init() {}, route() {} },
    archive: { fieldAt: () => 0 },
    acoustics: { roomOn: true },
    skin: { enabled: true },
    adaptation: { music: [0, 0, 0, 0] },
    anticipation: { drive: [0, 0, 0, 0] },
  };
  const synth = createSynth(chamber);
  chamber.synth = synth;
  synth.audio = { currentTime: 0, createGain: () => ({ gain: param(), connect() {} }) };
  synth.playing = true;
  const mix = createInterplay(chamber);
  mix.init();
  const voices = synth.notes.map((_, i) => {
    const detune = param();
    const { gain } = mix.band({ detune }, i);
    return { gain, detune };
  });
  const levels = synth.notes.map((note) => 2 ** (-note / 32));
  chamber.time.motion.bands = levels;

  function play(ambient, pitchGains = null) {
    if (ambient !== undefined) chamber.equalizer = { ambient, pitchGains };
    synth.audio.currentTime += 0.05;
    mix.step();
    const gains = voices.map(({ gain }) => gain.value);
    assert.ok(gains.every((gain) => gain >= 0.24 && gain <= 2.5));
    const energy = gains.reduce((sum, gain, i) => sum + (gain * levels[i]) ** 2, 0);
    return { energy, gains, bend: voices[0].detune.value, phrase: mix.phrase() };
  }
  return { chamber, play, levels };
}

test('projected zero gains distinguish adjacent notes and preserve the weighted chord energy', () => {
  const { play, levels } = instrument();
  const dry = play();
  const pitchGains = new Float32Array(levels.length).fill(1);
  pitchGains[1] = 1.5;
  pitchGains[2] = 0.75;
  const first = play(low, pitchGains);
  assert.ok(Math.abs(first.gains[1] / first.gains[2] - 2) < 1e-9);
  assert.ok(Math.abs(first.energy - dry.energy) < 1e-9);
  pitchGains[1] = 0.75;
  pitchGains[2] = 1.5;
  const second = play(low, pitchGains);
  assert.ok(Math.abs(second.gains[2] / second.gains[1] - 2) < 1e-9);
  assert.ok(Math.abs(second.energy - dry.energy) < 1e-9);
  assert.deepEqual(play(high, pitchGains).gains, second.gains);
});

test('only the projected signal shapes articulation and silence restores the original mix', () => {
  const { chamber, play, levels } = instrument();
  const dry = play();
  chamber.microphone = { ambient: { ...high, onset: 1, bands: [0, 0, 0, 1] } };
  assert.deepEqual(play(null), dry);
  const tone = play(low);
  const noise = play({ ...low, texture: 1 });
  assert.deepEqual(tone.gains, dry.gains);
  assert.deepEqual(noise.gains, dry.gains);
  assert.ok(noise.phrase.swing > tone.phrase.swing);
  assert.ok(noise.phrase.gate > tone.phrase.gate);
  play(high, new Float32Array(levels.length).fill(1.6).fill(0.8, 0, 7));
  assert.deepEqual(play(null), dry);
});

test('attacks bend even a lone partial and leave the previous phrase and tick duration intact', () => {
  const { play, levels } = instrument();
  levels.fill(0);
  levels[0] = 1;
  const bass = play(low);
  const steady = play(high);
  const committed = structuredClone(steady.phrase);
  const hit = play({ ...high, onset: 1 });
  assert.ok(hit.bend > steady.bend && hit.bend <= 70);
  assert.ok(Math.abs(hit.energy - steady.energy) < 1e-9);
  assert.ok(bass.phrase.shift < steady.phrase.shift && steady.phrase.shift < hit.phrase.shift);
  assert.ok(hit.phrase.answer < steady.phrase.answer);
  assert.ok(hit.phrase.swing > steady.phrase.swing);
  assert.ok(hit.phrase.gate > steady.phrase.gate);
  assert.deepEqual(steady.phrase, committed);
  for (const { phrase: basis } of [bass, steady, hit]) {
    const { duration } = timeGap({ basis, secondsPerTick: 0.2, ticks: 4, final: false }, 0);
    assert.equal(duration, 0.8);
  }
});

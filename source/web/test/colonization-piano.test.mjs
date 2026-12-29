import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera } from 'three';
import { hertz } from '../src/chamber/voices.js';
import { zeroRank, projectPiano, pianoRows } from '../src/colonization/zero-piano.js';
import { frameCamera } from '../src/colonization/camera.js';
import { squareContacts, squareSide } from '../src/colonization/square.js';
import { budPiano, budVoices } from '../src/colonization/piano.js';
import { rotationFlow } from '../src/colonization/flow.js';
import { spectrumResponse } from '../src/colonization/resonance.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} differs from ${b}`);
const votes = [{ label: 13, partner: 7, weight: 2 }, { label: 101, weight: 3 },
  { label: 13, weight: 1 }, { label: 179, weight: 2 }];

test('source primes retain the 88-key pitches and shared keys combine collision contributions', () => {
  const notes = budVoices(votes);
  assert.equal(notes.length, 2);
  const [a, b] = notes;
  assert.deepEqual(notes.map(v => v.rank), [13, 3]);
  assert.deepEqual(notes.map(v => v.contribution), [6, 2]);
  near(a.rate * hertz(a.root), hertz(34));
  near(b.rate * hertz(b.root), hertz(24));
  near(a.level / b.level, 3);
  near(a.level + b.level, 0.8);
  assert.deepEqual(budVoices([]), []);
});

test('the center square plays touching discs once per visit, including tangencies and simultaneous arrivals', () => {
  const frame = { width: 400, height: 200 };
  const contacts = squareContacts();
  const a = { node: 0, x: 218, y: 101, radius: 4 };
  const b = { node: 5, x: 216, y: 117, radius: 4.9 };
  assert.equal(squareSide(frame), 26);
  assert.deepEqual(contacts(frame, [a, b]), []);
  assert.deepEqual(contacts(frame, [a, b]), [], 'outside the side and rounded corner');
  a.x--;
  b.radius = 5;
  assert.deepEqual(contacts(frame, [b, a]), [0, 5]);
  a.x = 200;
  assert.deepEqual(contacts(frame, [a, b]), []);
  a.x = 182;
  assert.deepEqual(contacts(frame, [a, b]), []);
  a.x = 183;
  assert.deepEqual(contacts(frame, [a, b]), [0]);
  assert.deepEqual(contacts(frame, [b]), []);
  assert.deepEqual(contacts(frame, [a, b]), [0], 'visible again after clipping');
});

test('fast turns cross the square between frames, while resize, pause and initial layout stay silent', () => {
  const contacts = squareContacts();
  const frame = { width: 200, height: 400 };
  const bud = { node: 1, x: 100, y: 200, radius: 2 };
  const move = (x, y, silent) => {
    Object.assign(bud, { x, y });
    return contacts(frame, [bud], silent);
  };
  assert.deepEqual(move(100, 200), []);
  assert.deepEqual(move(40, 200), []);
  assert.deepEqual(move(160, 200), [1]);
  assert.deepEqual(move(160, 200), []);
  assert.deepEqual(move(100, 200, true), []);
  assert.deepEqual(move(100, 200), []);
  assert.deepEqual(move(160, 216), []);
  assert.deepEqual(move(40, 216), [], 'near miss');
  assert.deepEqual(move(40, 215), []);
  assert.deepEqual(move(160, 215), [1], 'tangent along the bottom');
  frame.width = 320;
  assert.deepEqual(move(160, 200), []);
  assert.deepEqual(move(160, 200), []);
});

function instrument(t, inline = false, blocked, events) {
  const life = new AbortController(), requests = [], contexts = [];
  const doc = Object.assign(new EventTarget(), {
    defaultView: new EventTarget(),
    getElementById: () => inline ? { textContent: '{"33":"AQI=","25":"AQI="}' } : null,
  });
  const param = () => ({
    setValueAtTime(value) { this.value = value; },
    setTargetAtTime(value, now, smoothing) { this.value = value; this.smoothing = smoothing; },
    linearRampToValueAtTime() {}, cancelScheduledValues() {},
  });
  const node = () => ({ outputs: [],
    connect(to) { this.to = to; this.outputs.push(to); },
    disconnect() { this.to = null; this.outputs.length = 0; },
  });
  class Context {
    currentTime = 0;
    state = blocked ? 'suspended' : 'running';
    sampleRate = 40960;
    destination = node();
    sources = [];
    constructor() { contexts.push(this); }
    async resume() {
      if (blocked) await blocked;
      this.state = 'running';
    }
    async suspend() { this.state = 'suspended'; }
    async close() { this.state = 'closed'; }
    createDynamicsCompressor() {
      return this.master = { ...node(), threshold: param(), knee: param() };
    }
    createAnalyser() {
      return this.analyser = { ...node(), frequencyBinCount: 2048,
        getFloatFrequencyData(bins) { bins.fill(-Infinity); bins[90] = -40; } };
    }
    async decodeAudioData(bytes) {
      assert.equal(bytes.byteLength, 2);
      return { numberOfChannels: 2, duration: 12 };
    }
    createGain() { return { ...node(), gain: param() }; }
    createPanner() { return { ...node(), positionX: param(), positionY: param(), positionZ: param() }; }
    createBufferSource() {
      const source = { ...node(), playbackRate: param(),
        start(time, offset) { this.time = time; this.offset = offset; },
        stop(end) { this.end = end; } };
      this.sources.push(source);
      return source;
    }
  }
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
  Object.defineProperty(globalThis, 'AudioContext', { configurable: true, value: Context });
  t.after(() => {
    life.abort();
    if (prior) Object.defineProperty(globalThis, 'AudioContext', prior);
    else delete globalThis.AudioContext;
  });
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    requests.push({ url, signal });
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(2) };
  });
  return { life, doc, requests, contexts, piano: budPiano(doc, life.signal, () => {}, events) };
}

test('only accepted gestures train memory, and predictions play a single colored prime on the same bus', async t => {
  const input = [];
  const { contexts, requests, piano, doc } = instrument(t, false, undefined, {
    onInput(node, now) { input.push([node, now]); return true; },
    onStop() { input.push('stopped'); },
  });
  t.mock.method(performance, 'now', () => 1500);
  const next = { label: 13, node: 3, interval: 0.5, due: false };
  assert.equal(piano.answer(next), false);
  assert.equal(contexts.length, 0);
  await piano.play(1, votes);
  assert.deepEqual(input, [[1, 1.5]]);
  const [ctx] = contexts;
  assert.equal(piano.answer(next), false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ctx.sources.length, 2);
  ctx.currentTime = 0.5;
  assert.ok(piano.answer({ ...next, due: true }));
  assert.equal(ctx.sources.length, 3);
  const reply = ctx.sources.at(-1);
  near(reply.playbackRate.value * hertz(33), hertz(34));
  near(reply.end - reply.time, 1);
  assert.equal(reply.to.to.to, ctx.master);
  assert.equal(piano.active.get(3), 1);
  assert.equal(requests.length, 2);
  assert.ok(piano.sample().power[90] > 0);
  assert.equal(input.length, 1);
  doc.hidden = true;
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.deepEqual(input.at(-1), 'stopped');
  assert.equal(piano.active.size, 0);
  assert.equal(ctx.state, 'closed');
  assert.equal(piano.answer({ ...next, due: true }), false);
});

test('each attack follows its own moving 3D point through orbit with a single spatializer per chord', async t => {
  const { contexts, piano } = instrument(t, false, undefined, { onInput: () => true });
  const camera = new PerspectiveCamera();
  let x = -0.2;
  const read = (i, out) => out.set(i === 1 ? x : 0.2, 0.1, 0.1);
  const spatialize = yaw => {
    frameCamera(camera, 800, 600, yaw, 0);
    piano.spatialize(camera, read);
  };
  spatialize(0);
  await piano.play(1, votes);
  const [ctx] = contexts;
  const first = ctx.sources[0].to.to.to;
  assert.equal(first, ctx.sources[1].to.to.to);
  assert.equal(first.to, ctx.master);
  assert.equal(first.panningModel, 'HRTF');
  assert.ok(first.positionX.value < 0 && first.positionY.value > 0 && first.positionZ.value < 0);
  const next = { label: 13, node: 3, interval: 1, due: true };
  piano.answer(next);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(piano.answer(next));
  const other = ctx.sources.at(-1).to.to.to;
  assert.notEqual(other, first);
  assert.ok(other.positionX.value > 0);
  const initial = first.positionX.value;
  x *= 2;
  spatialize(0);
  near(first.positionX.value, initial * 2);
  assert.ok(first.positionX.smoothing > 0);
  spatialize(Math.PI);
  assert.ok(first.positionX.value > 0 && other.positionX.value < 0);
  assert.ok(first.positionZ.value < -1);
  ctx.sources[0].onended();
  assert.equal(first.to, ctx.master);
  ctx.sources[1].onended();
  assert.equal(first.to, null);
  piano.stop();
  assert.equal(other.to, null);
});

test('a superseded forecast finishing its download cannot sound or relight the bud', async t => {
  const { piano, contexts } = instrument(t, false, undefined, { onInput: () => true });
  await piano.play(1, votes);
  const [ctx] = contexts;
  const next = { label: 59, node: 3, interval: 1, due: true };
  const gate = Promise.withResolvers();
  ctx.decodeAudioData = () => gate.promise;
  assert.equal(piano.answer(next), false);
  await piano.play(2, votes);
  gate.resolve({ numberOfChannels: 2, duration: 12 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ctx.sources.length, 4);
  assert.equal(piano.active.has(3), false);
});

test('simultaneous contacts share gain and recordings but keep separate attacks and colors', async t => {
  const row = new Float64Array(88).fill(1 / 88);
  const { contexts, requests, piano } = instrument(t, false, undefined, {
    zeroSpectrum: new Map([[13, row]]),
  });
  await piano.playTogether([1, 3], { 1: votes, 3: votes });
  const [ctx] = contexts;
  assert.equal(ctx.sources.length, 88, 'identical layers share their sample cursors');
  assert.equal(requests.length, 23);
  assert.deepEqual([...piano.active.keys()], [1, 3]);
  const mixes = ctx.sources.flatMap(s => s.outputs);
  assert.equal(mixes.length, 176);
  assert.equal(new Set(mixes.map(m => m.to)).size, 2);
  assert.ok(ctx.sources.every(s => s.end > 3));
  for (const mix of mixes) near(mix.gain.value, 0.8 / 176);
  ctx.currentTime = 0.5;
  await piano.play(4, votes);
  assert.equal(ctx.sources.length, 176);
  for (const source of ctx.sources.slice(0, 88)) {
    assert.ok(source.end > 0.51 && source.end < 0.6);
    source.onended();
  }
  assert.deepEqual([...piano.active.keys()], [4]);
});

test('a sweep across the keyboard shares every pending download', async t => {
  const { contexts, requests, piano } = instrument(t);
  await piano.play(1, votes);
  const primes = [2, 5, 7, 11, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67];
  const sweep = [...primes, ...primes].map(label => piano.play(label, [{ label }]));
  await Promise.all(sweep);
  assert.ok(requests.length > 12);
  assert.equal(requests.length, new Set(requests.map(r => r.url)).size);
  assert.equal(contexts[0].sources.length, 2 + sweep.length);
});

test('blocked contacts never queue sound, download samples or color buds on unlock', async t => {
  const gate = Promise.withResolvers();
  const { contexts, requests, doc, piano } = instrument(t, false, gate.promise);
  const first = piano.play(1, votes);
  await piano.play(2, votes);
  assert.equal(requests.length, 0);
  assert.equal(piano.active.size, 0);
  piano.unlock();
  gate.resolve();
  await first;
  assert.equal(contexts[0].sources.length, 0);
  assert.equal(requests.length, 0);
  await piano.play(3, votes);
  await piano.play(4, votes);
  assert.equal(contexts[0].sources.length, 4);
  assert.deepEqual([...piano.active.keys()], [3, 4]);
});

test('sampled chord reaches the output and excites the two-way fluid with no microphone', async t => {
  const { contexts, requests, piano, life } = instrument(t);
  assert.equal(contexts.length, 0);
  assert.equal(piano.sample(), undefined);
  await piano.play(1, votes);
  const [ctx] = contexts;
  assert.deepEqual(requests.map(r => r.url), ['/piano/33.mp3', '/piano/25.mp3']);
  assert.equal(ctx.sources.length, 2);
  assert.equal(ctx.sources[0].time, ctx.sources[1].time);
  for (const s of ctx.sources) {
    assert.equal(s.to.to.to, ctx.master);
    assert.ok(s.offset + s.playbackRate.value * (s.end - s.time) < s.offset + 4);
  }
  assert.equal(ctx.master.to, ctx.analyser);
  assert.equal(ctx.analyser.to, ctx.destination);
  ctx.currentTime = 0.1;
  const sample = piano.sample();
  assert.ok(sample.power[90] > 0);
  assert.equal(piano.active.get(1), 1);
  const trace = { nodes: [{ parent: -1, position: [0, 0, 0] }, { parent: 0, position: [0.5, 0, 0] }],
    roots: 1, votes: [[], votes], limbs: [{}], weightUnit: 8 };
  const flow = rotationFlow(trace, { cells: 8 });
  assert.ok(flow.advance(0.1, [0, 0, 0], undefined, sample));
  assert.ok(flow.offsets[3] > 0);
  assert.deepEqual([...flow.offsets.slice(0, 3)], [0, 0, 0]);
  ctx.currentTime = Math.max(...ctx.sources.map(s => s.end)) - 0.175;
  piano.sample();
  near(piano.active.get(1), 0.5);
  await piano.play(1, votes);
  assert.equal(requests.length, 2);
  ctx.sources.slice(0, 2).forEach(s => s.onended());
  assert.equal(piano.active.get(1), 1);
  ctx.sources.slice(2).forEach(s => s.onended());
  assert.equal(piano.active.size, 0);
  assert.equal(piano.sample(), undefined);
  assert.equal(ctx.state, 'suspended');
  life.abort();
  assert.equal(ctx.state, 'closed');
});

test('embedded samples play offline and a hidden view discards delayed loading', async t => {
  const { contexts, doc, requests, piano } = instrument(t, true);
  await piano.play(4, votes);
  assert.equal(contexts[0].sources.length, 2);
  assert.equal(requests.length, 0);
  piano.stop();
  const loading = piano.play(3, votes);
  doc.hidden = true;
  doc.dispatchEvent(new Event('visibilitychange'));
  await loading;
  assert.equal(contexts[1].sources.length, 0);
  assert.equal(contexts[1].state, 'closed');
  assert.equal(piano.active.size, 0);
});

test('piano and ambient power add before resonance compression, even on different device clocks', () => {
  const bank = spectrumResponse();
  const a = { power: [0, 0.2, 0.01], binHz: 80 };
  for (const b of [{ power: [0, 0.15, 0.1], binHz: 80 }, { power: [0, 0.3, 0.4, 0.1], binHz: 93 }]) {
    const response = input => { bank.read(input); return bank.response(6.6, 0.08); };
    near(response([a, b]), response(a) + response(b));
  }
});

test('each ordinate sounds on its actual source primes, including across the 88-key seam', () => {
  const heights = [21, 108, 109, 197].map(key => hertz(key) / 17);
  assert.deepEqual(heights.map(zeroRank), [0, 87, 0, 0]);
  const data = projectPiano({
    heights, offsets: [0, 2, 4, 6, 8], primes: [2, 3, 5, 7], counts: [2, 0, 3, 3],
    picks: [0, 2, 0, 3, 2, 3, 3, 2],
  });
  const packed = Buffer.from(data).toString('base64');
  const primes = [[2], [5], [7]];
  const rows = pianoRows(primes, packed);
  assert.throws(() => pianoRows([[2]], packed), RangeError);
  const power = i => 1 / (0.25 + heights[i] ** 2);
  assert.ok(Math.abs(rows.get(2)[87] - power(1) / (power(0) + power(1))) < 1e-10);
  assert.equal(rows.get(5)[0], 1);
  assert.ok(rows.get(7)[87] > 0 && rows.get(7)[87] < 1);
  const chord = budVoices([{ label: 5, partner: 7, weight: 3 }, { label: 5, weight: 1 }], rows);
  assert.deepEqual(chord.map(v => v.rank), [0]);
  near(chord[0].level, 0.8);
  assert.deepEqual(budVoices([{ label: 3 }], rows), []);
  const mix = budVoices([{ label: 5, weight: 3 }, { label: 2 }], rows);
  near(mix.find(v => v.rank === 0).level, 0.2 * (3 + rows.get(2)[0]));
  near(mix.reduce((sum, v) => sum + v.level, 0), 0.8);
});

test('a cold sweep learns each gesture, avoids a backlog, then damps re-struck keys', async t => {
  const input = [];
  const row = new Float64Array(88).fill(1 / 88);
  const { contexts, requests, piano } = instrument(t, false, undefined, {
    zeroSpectrum: new Map([[13, row]]), onInput(node) { input.push(node); },
  });
  const play = node => piano.play(node, [{ label: 13 }]);
  await Promise.all([play(1), play(2), play(3)]);
  assert.deepEqual(input, [1, 2, 3]);
  const [ctx] = contexts;
  assert.equal(ctx.sources.length, 88);
  assert.equal(new Set(ctx.sources.map(source => source.to.to)).size, 1);
  assert.equal(new Set(ctx.sources.map(source => source.time)).size, 1);
  assert.equal(new Set(ctx.sources.map(source => source.end)).size, 1);
  for (const source of ctx.sources) near(source.to.gain.value, 0.8 / 88);
  assert.equal(requests.length, 23);
  assert.deepEqual([...piano.active.keys()], [3]);
  ctx.currentTime = 0.5;
  await play(4);
  assert.equal(requests.length, 23);
  assert.equal(ctx.sources.length, 176);
  for (const source of ctx.sources.slice(0, 88)) {
    assert.ok(source.end > 0.51 && source.end < 0.6);
    source.onended();
  }
  assert.deepEqual([...piano.active.keys()], [4]);
});

test('a prediction uses only the winner’s combined zero note and never teaches itself', async t => {
  const input = [];
  const zeroSpectrum = new Map([[13, [0.25, 0.75]], [101, [0, 0, 1]]]);
  const { piano, contexts } = instrument(t, false, undefined, {
    zeroSpectrum, onInput(node) { input.push(node); return true; },
  });
  await piano.play(2, [{ label: 13 }, { label: 101 }]);
  const [ctx] = contexts;
  assert.equal(ctx.sources.length, 3);
  const next = { label: 13, node: 4, interval: 0.5, due: true };
  assert.equal(piano.answer(next), false);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(piano.answer(next));
  assert.equal(ctx.sources.length, 5);
  const [low, high] = ctx.sources.slice(3);
  assert.equal(low.to.to, high.to.to);
  assert.notEqual(low.to.to, ctx.sources[0].to.to);
  near(low.to.gain.value, 0.12);
  near(high.to.gain.value, 0.36);
  near(low.playbackRate.value * hertz(21), hertz(21));
  near(high.playbackRate.value * hertz(21), hertz(22));
  assert.deepEqual(input, [2]);
});

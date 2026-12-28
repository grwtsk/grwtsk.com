import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera } from 'three';
import { hertz } from '../src/chamber/voices.js';
import { zeroRank, projectPiano, pianoRows } from '../src/colonization/zero-piano.js';
import { frameCamera, orbit } from '../src/colonization/camera.js';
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

test('a tap plays the latched tip once, drags and cancellations never play, and only background double-clicks rewind', () => {
  const played = [], picked = [];
  const canvas = Object.assign(new EventTarget(), {
    clientWidth: 600, clientHeight: 500, setPointerCapture() {},
    getBoundingClientRect: () => ({ left: 10, top: 25 }),
  });
  const life = new AbortController();
  const advance = orbit(canvas, life.signal, () => {}, 20, {
    pick(x, y, pad) { picked.push([x, y, pad]); return x < 100 ? 42 : undefined; },
    onPlay: i => played.push(i),
  });
  const tick = delta => advance({ delta, width: 600, height: 500, reduced: false });
  const pointer = (type, x = 60, pointerType = 'mouse') =>
    canvas.dispatchEvent(Object.assign(new Event(type), { pointerType, button: 0, pointerId: 7,
      clientX: x, clientY: 100, isPrimary: true }));
  const start = tick(0).time;
  pointer('pointerdown');
  pointer('pointermove', 81);
  pointer('pointerup');
  pointer('pointerdown');
  pointer('pointercancel');
  pointer('pointerup');
  assert.deepEqual(played, []);
  pointer('pointerdown');
  pointer('pointerup');
  pointer('lostpointercapture');
  pointer('pointerdown', 60, 'touch');
  pointer('pointerup', 65, 'touch');
  assert.deepEqual(played, [42, 42]);
  assert.deepEqual(picked.at(-1), [50, 75, 10]);
  canvas.dispatchEvent(new Event('dblclick'));
  assert.ok(tick(0.2).time >= start);
  pointer('pointerdown', 180);
  pointer('pointerup', 180);
  canvas.dispatchEvent(new Event('dblclick'));
  assert.ok(tick(0.5).time < start);
  assert.deepEqual(played, [42, 42]);
  life.abort();
});

test('the moving mouse enters each visible tip once, including coalesced motion and re-entry', () => {
  const played = [], life = new AbortController();
  const canvas = Object.assign(new EventTarget(), {
    clientWidth: 600, clientHeight: 500, setPointerCapture() {},
    getBoundingClientRect: () => ({ left: 10, top: 25 }),
  });
  const advance = orbit(canvas, life.signal, () => {}, 20, {
    pick: (x, y, pad) => y === 75 && pad === 3 && x < 100 ? Math.floor(x / 50) : undefined,
    onPlay: (node, hover) => played.push([node, hover]),
  });
  const point = clientX => ({ clientX, clientY: 100 });
  const move = (x, extra = {}) => canvas.dispatchEvent(Object.assign(new Event('pointermove'),
    { pointerType: 'mouse', ...point(x), ...extra }));
  move(20, { pointerType: 'touch' });
  move(20, { pointerType: 'pen' });
  move(20, { buttons: 1 });
  move(20, { isPrimary: false });
  assert.equal(played.length, 0);
  move(20);
  move(22);
  advance({ delta: 0.15, width: 600, height: 500, reduced: false });
  assert.deepEqual(played, [[0, true]]);
  move(20, { getCoalescedEvents: () => [21, 70, 71, 140, 80, 20].map(point) });
  assert.deepEqual(played.map(hit => hit[0]), [0, 1, 1, 0]);
  canvas.dispatchEvent(new Event('pointerleave'));
  move(20);
  life.abort();
  move(70);
  assert.deepEqual(played.map(hit => hit[0]), [0, 1, 1, 0, 0]);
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
  const node = () => ({ connect(to) { this.to = to; }, disconnect() { this.to = null; } });
  class Context {
    currentTime = 0;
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
  await piano.play(1, votes, true);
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

test('hover plays once, merges an immediate click, and permits deliberate repeats', async t => {
  const { contexts, piano } = instrument(t);
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  await piano.play(1, votes, true);
  const [ctx] = contexts;
  assert.equal(ctx.sources.length, 2);
  assert.equal(piano.active.get(1), 1);
  ctx.currentTime = 0.1;
  assert.ok(piano.sample().power[90] > 0);
  await piano.play(1, votes);
  assert.equal(ctx.sources.length, 2);
  await piano.play(1, votes);
  assert.equal(ctx.sources.length, 4);
  await piano.play(2, votes, true);
  now += 200;
  await piano.play(2, votes);
  assert.equal(ctx.sources.length, 8);
});

test('a sweep across the keyboard shares every pending download', async t => {
  const { contexts, requests, piano } = instrument(t);
  await piano.play(1, votes, true);
  const primes = [2, 5, 7, 11, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67];
  const sweep = [...primes, ...primes].map(label => piano.play(label, [{ label }], true));
  await Promise.all(sweep);
  assert.ok(requests.length > 12);
  assert.equal(requests.length, new Set(requests.map(r => r.url)).size);
  assert.equal(contexts[0].sources.length, 2 + sweep.length);
});

test('locked hover never queues chords, downloads samples or colors buds on the first click', async t => {
  const gate = Promise.withResolvers();
  const { contexts, requests, doc, piano } = instrument(t, false, gate.promise);
  const first = piano.play(1, votes, true);
  await piano.play(2, votes, true);
  assert.equal(requests.length, 0);
  assert.equal(piano.active.size, 0);
  doc.dispatchEvent(new Event('pointerdown'));
  gate.resolve();
  await first;
  assert.equal(contexts[0].sources.length, 0);
  assert.equal(requests.length, 0);
  await piano.play(3, votes);
  await piano.play(4, votes, true);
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

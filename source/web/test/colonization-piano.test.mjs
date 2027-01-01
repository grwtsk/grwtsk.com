import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera } from 'three';
import { hertz } from '../src/chamber/voices.js';
import { zeroRank, projectPiano, pianoRows } from '../src/colonization/zero-piano.js';
import { frameCamera } from '../src/colonization/camera.js';
import { circleContacts, circleRadius } from '../src/colonization/circular-contact.js';
import { budPiano, budVoices } from '../src/colonization/piano.js';
import { rotationFlow } from '../src/colonization/flow.js';
import { budResonance } from '../src/colonization/resonance.js';
import { lightSpeed } from '../src/colonization/dynamics.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} differs from ${b}`);
const bass = rank => 27.5 * 2 ** (3 * rank / 87);
const realRow = mass => ({ mass, real: mass, imag: new Float64Array(mass.length) });
const votes = [{ label: 13, partner: 7, weight: 2 }, { label: 101, weight: 3 },
  { label: 13, weight: 1 }, { label: 179, weight: 2 }];

test('source primes keep their 88 ranks in the low register and shared ranks combine contributions', () => {
  const notes = budVoices(votes);
  assert.equal(notes.length, 2);
  const [a, b] = notes;
  assert.deepEqual(notes.map(v => v.rank), [13, 3]);
  assert.deepEqual(notes.map(v => v.contribution), [6, 2]);
  near(a.frequency, bass(13));
  near(b.frequency, bass(3));
  near(a.level / b.level, 3);
  near(a.level + b.level, 0.8);
  assert.deepEqual(budVoices([]), []);
});

function edgesOnly() {
  const track = circleContacts();
  return (...args) => {
    const { entered, exited, levels } = track(...args);
    for (const node of entered) assert.ok(levels.get(node) > 0);
    for (const node of exited) assert.ok(!levels.has(node));
    return { entered, exited };
  };
}

test('contact follows visible discs through tangency, clipping and re-entry', () => {
  const frame = { width: 400, height: 200, focusCircle: { pixels: 13 } };
  const contacts = edgesOnly();
  const a = { node: 0, x: 218, y: 100, radius: 4 };
  const b = { node: 5, x: 209, y: 112, radius: 1.9 };
  const still = { entered: [], exited: [] };
  assert.equal(circleRadius(frame), 13);
  assert.deepEqual(contacts(frame, [a, b]), still);
  assert.deepEqual(contacts(frame, [a, b]), still, 'just outside along the axis and a diagonal');
  a.x--;
  b.radius = 2;
  assert.deepEqual(contacts(frame, [b, a]), { entered: [0, 5], exited: [] });
  a.x = 200;
  assert.deepEqual(contacts(frame, [a, b]), still);
  a.x = 182;
  assert.deepEqual(contacts(frame, [a, b]), { entered: [], exited: [0] });
  a.x = 183;
  assert.deepEqual(contacts(frame, [a, b]), { entered: [0], exited: [] });
  assert.deepEqual(contacts(frame, [b]), { entered: [], exited: [0] });
  assert.deepEqual(contacts(frame, [a, b]), { entered: [0], exited: [] });
  assert.deepEqual(contacts(frame, []), { entered: [], exited: [0, 5] });
});

test('only rendered contacts attack, and resizing can release a held note', () => {
  const contacts = edgesOnly();
  const frame = { width: 200, height: 400, focusCircle: { pixels: 13 } };
  const move = (x, silent) => contacts(frame, [{ node: 1, x, y: 200, radius: 2 }], silent);
  const still = { entered: [], exited: [] };
  const exit = { entered: [], exited: [1] };
  assert.deepEqual(move(100), still, 'initial layout');
  assert.deepEqual(move(40), exit);
  assert.deepEqual(move(160), still, 'no visible touch between frames');
  assert.deepEqual(move(100, true), still, 'paused');
  assert.deepEqual(move(100), still);
  assert.deepEqual(move(160), exit);
  assert.deepEqual(move(115), { entered: [1], exited: [] });
  frame.width = 320;
  assert.deepEqual(move(115), exit);
  frame.width = 200;
  assert.deepEqual(move(100), still);
});

test('gain follows radial distance in CSS pixels while the disc controls contact', () => {
  const track = circleContacts();
  const frame = { width: 400, height: 200, focusCircle: { pixels: 13 } };
  const weight = (x, y, radius = 2) => track(frame, [{ node: 2, x: 200 + x, y: 100 + y, radius }]).levels.get(2);
  near(weight(0, 0), 1);
  near(weight(6.5, 0), Math.SQRT1_2);
  near(weight(3, 4), weight(-5, 0, 6));
  near(weight(-13, 0), 0.25);
  near(weight(0, 13), 0.25);
  near(weight(5, 12), 0.25);
  near(weight(9, 12), weight(15, 0));
  assert.equal(weight(13, 13), undefined);
  assert.equal(weight(9.01, 12), undefined);
  assert.ok(weight(15, 0) > 0);
  assert.equal(weight(15.01, 0), undefined);
  const resized = track({ width: 400, height: 800, focusCircle: { pixels: 26 } },
    [{ node: 2, x: 226, y: 400, radius: 2 }]);
  assert.deepEqual(resized.entered, []);
  near(resized.levels.get(2), 0.25);
});

function instrument(t, events, blocked) {
  const life = new AbortController(), requests = [], contexts = [];
  const doc = Object.assign(new EventTarget(), { defaultView: new EventTarget() });
  const param = () => ({
    events: [],
    setValueAtTime(value, time) { this.value = value; this.events.push([time, value]); },
    setTargetAtTime(value, now, smoothing) { this.value = value; this.smoothing = smoothing; },
    linearRampToValueAtTime(value, time) { this.events.push([time, value]); },
    cancelScheduledValues(time) { this.events = this.events.filter(([at]) => at < time); },
  });
  const node = () => ({ outputs: [],
    connect(to) { this.to = to; this.outputs.push(to); },
    disconnect(target) {
      if (target) this.outputs.splice(this.outputs.indexOf(target), 1);
      else this.outputs.length = 0;
      this.to = this.outputs.at(-1) ?? null;
    },
  });
  class Context {
    currentTime = 0;
    state = blocked ? 'suspended' : 'running';
    sampleRate = 40960;
    destination = node();
    sources = [];
    gates = [];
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
    createGain() { return { ...node(), gain: { ...param(), value: 1 } }; }
    createDelay() { return { ...node(), delayTime: param() }; }
    createPanner() { return { ...node(), positionX: param(), positionY: param(), positionZ: param() }; }
    createConstantSource() {
      const gate = { ...node(), offset: param(),
        start(time) { this.time = time; }, stop(end) { this.end = end; } };
      this.gates.push(gate);
      return gate;
    }
    createPeriodicWave(real, imag, options) {
      assert.deepEqual([...real], [0, 1]);
      assert.deepEqual([...imag], [0, 0]);
      assert.equal(options.disableNormalization, true);
      return { real, imag };
    }
    createOscillator() {
      const source = { ...node(), frequency: param(),
        setPeriodicWave(wave) { this.wave = wave; this.type = 'custom'; },
        start(time) { this.time = time; },
        stop(end = this.context.currentTime) { this.end = end; }, context: this };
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
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url);
    throw new Error('tone synthesis must be local');
  });
  t.after(() => assert.deepEqual(requests, []));
  return { life, doc, contexts, piano: budPiano(doc, life.signal, () => {}, events) };
}

test('only accepted gestures train memory, and predictions play a single colored prime on the same bus', async t => {
  const input = [];
  const { contexts, piano, doc } = instrument(t, {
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
  assert.equal(ctx.sources.length, 2);
  ctx.currentTime = 0.5;
  assert.ok(piano.answer({ ...next, due: true }));
  assert.equal(ctx.sources.length, 3);
  const reply = ctx.sources.at(-1);
  near(reply.frequency.value, bass(13));
  near(reply.end - reply.time, 1);
  assert.equal(reply.to.to.to, ctx.master);
  assert.equal(piano.active.get(3), 1);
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
  const { contexts, piano } = instrument(t, { onInput: () => true });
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

test('one prime mix feeds independent metric gains and propagation phases', async t => {
  const row = realRow(Float64Array.of(0.25, 0.75));
  const { contexts, piano } = instrument(t, { zeroSpectrum: new Map([[13, row]]) });
  const camera = new PerspectiveCamera();
  frameCamera(camera, 800, 600, 0, 0);
  const read = (i, out) => out.set(0, 0, i === 1 ? -0.3 : 0.3);
  const field = {
    width: 2, spacing: 0.2,
    rate: (x, y, z) => 1 / (1 + 0.01 * (1 - z)),
    lapse: (x, y, z) => 0.995 + 0.005 * z,
  };
  piano.spatialize(camera, read, field);
  const bank = { 1: [{ label: 13 }], 2: [{ label: 13, weight: 2 }, { label: 13, weight: 3 }] };
  await piano.updateContacts({ entered: [1, 2], exited: [] }, bank);
  const [ctx] = contexts, quantum = 128 / ctx.sampleRate;
  const bus = ctx.sources[0].to.to;
  assert.equal(bus.gain.value, 1);
  const [a, b] = bus.outputs;
  assert.notEqual(a, b);
  assert.equal(ctx.sources.length, 4);
  const basis = ctx.sources.map(s => [s.frequency.value, ...s.outputs.map(mix => mix.gain.value)]);
  for (const s of ctx.sources) {
    assert.equal(s.outputs.length, 1);
    assert.equal(s.outputs[0].to, bus);
  }
  for (const [i, delay] of [a, b].entries()) {
    const shift = delay.to, gate = ctx.gates[i], z = i ? 0.3 : -0.3;
    // The midpoint rule integrates this linear excess slowness exactly,
    // even with a half-cell remainder before leaving the box at z = 1.
    const time = quantum + 0.005 * (1 - z) ** 2 / lightSpeed;
    near(delay.delayTime.value, time);
    near(shift.gain.value, field.lapse(0, 0, z));
    assert.equal(shift.to.gain, gate.to);
    assert.equal(shift.to.to.panningModel, 'HRTF');
    assert.equal(shift.to.to.to, ctx.master);
    near(gate.offset.events[0][0], time);
    near(gate.offset.events.at(-1)[1], Math.SQRT1_2);
  }
  // No extra carrier or attack. One declaration shapes the selected
  // path and both contacts retain their signed memory response.
  const bounds = { inner: 0.2, outer: 0.4 };
  const playback = { c: 0.5 * lightSpeed, recall: { at: i => i === 1 ? -0.5 : 0.5 }, forecast: { node: 1, strength: 0.6 } };
  piano.spatialize(camera, read, field, bounds, playback);
  near(a.delayTime.value, quantum + 0.005 * 1.3 ** 2 / playback.c);
  const bias = 0.25 * (1 - 0.5 / 0.87);
  near(a.to.gain.value, Math.sqrt(0.7) * field.lapse(0, 0, -0.3) * (1 - Math.log2(1.5 + bias)));
  near(b.to.gain.value, field.lapse(0, 0, 0.3) * (1 - Math.log2(1.5 - bias)));
  assert.equal(ctx.gates.length, 2);
  // With the camera on the other side the ray stops at z = -1.
  ctx.currentTime = 2;
  frameCamera(camera, 800, 600, Math.PI, 0);
  piano.spatialize(camera, read, field);
  near(a.delayTime.value, quantum + 0.005 * (4 - 1.3 ** 2) / lightSpeed);
  near(b.delayTime.value, quantum + 0.005 * (4 - 0.7 ** 2) / lightSpeed);
  near(a.delayTime.smoothing, quantum);
  near(b.to.gain.smoothing, quantum);
  piano.spatialize(camera, read, { ...field, rate: () => 1, lapse: () => 1 });
  near(a.delayTime.value, quantum);
  near(b.delayTime.value, quantum);
  near(a.to.gain.value, 1);
  piano.spatialize(camera, read, { ...field, rate: () => 1.01 });
  near(a.delayTime.value, quantum + (1 / 1.01 - 1) * 0.7 / lightSpeed);
  piano.spatialize(camera, read, { ...field, rate: () => 1.1 });
  assert.equal(a.delayTime.value, 0, 'a time advance must stay causal');
  assert.deepEqual(ctx.sources.map(s => [s.frequency.value, ...s.outputs.map(mix => mix.gain.value)]), basis);
  assert.equal(ctx.gates.length, 2);
  const gains = [a.to, b.to];
  await piano.updateContacts({ entered: [], exited: [1] }, bank);
  ctx.gates[0].onended();
  assert.equal(a.to, null);
  assert.equal(gains[0].to, null);
  assert.equal(b.to, gains[1]);
  assert.deepEqual(bus.outputs, [b]);
  piano.stop();
  assert.equal(b.to, null);
  assert.equal(gains[1].to, null);
  assert.equal(bus.outputs.length, 0);
  assert.ok(ctx.sources.every(s => !s.outputs.length && s.end === ctx.currentTime));
});

test('blur fades the local gain logarithmically on both sides of focus without ending contact', async t => {
  const row = realRow(new Float64Array(88).fill(1 / 88));
  const { contexts, piano } = instrument(t, { zeroSpectrum: new Map([[13, row]]) });
  const camera = new PerspectiveCamera();
  frameCamera(camera, 800, 600, 0, 0);
  const field = { width: 2, spacing: 0.2, rate: () => 1, lapse: () => 0.993 };
  const bounds = { inner: 0.2, outer: 0.6 };
  const frame = { width: 800, height: 600 }, track = circleContacts();
  const bank = { 1: [{ label: 13 }] };
  // All points on the camera axis project to the exact same screen center.
  const dot = { node: 1, x: 400, y: 300, radius: 2 };
  const spatialize = (z, focus) => piano.spatialize(camera, (_, out) => out.set(0, 0, z), field, focus);
  track(frame, []);
  spatialize(-0.7, bounds);
  await piano.updateContacts(track(frame, [dot]), bank);
  const [ctx] = contexts, [gate] = ctx.gates;
  const sources = ctx.sources.slice(), gain = sources[0].to.to.to.to.gain;
  assert.equal(sources.length, 176);
  near(gain.value, field.lapse() * (1 - Math.log2(1.87)));
  assert.ok(gain.value > 0, 'a fully blurred contact remains audible');
  const envelope = gate.offset.events.slice();
  near(envelope.at(-1)[1], 1);
  async function check(z, focus, blur) {
    ctx.currentTime += 0.05;
    spatialize(z, focus);
    await piano.updateContacts(track(frame, [dot]), bank);
    near(gain.value, field.lapse() * (1 - Math.log1p(blur) / Math.LN2));
    assert.ok(gain.smoothing > 0, 'smooth changes on the audio clock');
    assert.equal(piano.active.get(1), 1);
    assert.equal(gate.end, undefined);
    assert.deepEqual(gate.offset.events, envelope, 'the center-distance envelope stays at unity');
    assert.equal(ctx.gates.length, 1);
    assert.equal(ctx.sources.length, sources.length);
    assert.ok(sources.every((s, i) => s === ctx.sources[i] && s.end === undefined && s.time === 0));
    return gain.value;
  }
  for (const sign of [1, -1]) {
    let previous = Infinity;
    // At half the inner radius the shader uses smoothstep((1/2)^4).
    for (const [r, blur] of [[0, 0], [0.1, 0.13 * 46 / 4096], [0.2, 0.13],
      [0.4, 0.5], [0.6, 0.87], [0.9, 0.87]]) {
      const value = await check(sign * r, bounds, blur);
      assert.ok(value <= previous && value >= 0);
      previous = value;
    }
  }
  // Reframing can bring a stationary, distant tip back into focus.
  await check(-0.9, { inner: 0.9, outer: 1.2 }, 0.13);
  await check(-0.9, undefined, 0);
  await check(0, bounds, 0);
  await piano.updateContacts(track(frame, []), bank);
  near(gate.end, ctx.currentTime + 0.012);
  assert.equal(piano.active.size, 0);
});

test('an exit before a delay fills cancels the pending attack with no late sound', async t => {
  const { contexts, piano } = instrument(t);
  const camera = new PerspectiveCamera();
  frameCamera(camera, 800, 600, 0, 0);
  piano.spatialize(camera, (_, out) => out.set(0, 0, 0),
    { width: 2, spacing: 0.25, rate: () => 0.99, lapse: () => 0.995 });
  await piano.updateContacts({ entered: [1], exited: [] }, { 1: votes });
  const [ctx] = contexts, [gate] = ctx.gates;
  ctx.currentTime = 0.001;
  assert.ok(gate.offset.events[0][0] > ctx.currentTime);
  await piano.updateContacts({ entered: [], exited: [1] }, {});
  assert.ok(gate.offset.events.every(([, value]) => value === 0));
  near(gate.end, ctx.currentTime + 0.012);
  assert.equal(piano.active.size, 0);
});

test('a forecast stays silent until due and uses the current winner', async t => {
  const { piano, contexts } = instrument(t, { onInput: () => true });
  await piano.play(1, votes);
  const [ctx] = contexts;
  assert.equal(piano.answer({ label: 59, node: 3, interval: 1, due: false }), false);
  assert.ok(piano.answer({ label: 67, node: 4, interval: 1, due: true }));
  assert.equal(ctx.sources.length, 3);
  near(ctx.sources.at(-1).frequency.value, bass(67));
  assert.equal(piano.active.has(3), false);
  assert.equal(piano.active.has(4), true);
});

test('each contact sustains independently and shares the pitch bank until the last release', async t => {
  const row = new Float64Array(88).fill(1 / 88);
  const { contexts, piano } = instrument(t, { zeroSpectrum: new Map([[13, realRow(row)]]) });
  const bank = { 1: [{ label: 13 }], 3: [{ label: 13, weight: 7 }], 4: [{ label: 13 }] };
  const change = (entered, exited) => piano.updateContacts({ entered, exited }, bank);
  await change([1, 3], []);
  const [ctx] = contexts;
  const [a, b] = ctx.gates;
  assert.equal(ctx.sources.length, 176);
  assert.deepEqual(ctx.sources.map(s => s.frequency.value), Array.from({ length: 176 }, (_, i) => bass(i >> 1)));
  assert.deepEqual([0, 29, 58, 87].map(rank => ctx.sources[rank * 2].frequency.value), [27.5, 55, 110, 220]);
  assert.ok(ctx.sources.every((s, i) => s.type === (i % 2 ? 'custom' : 'sine') && s.end === undefined));
  assert.equal(a.time, b.time);
  assert.deepEqual(a.offset.events, [[0, 0], [0.012, 1 / Math.sqrt(2)]]);
  const mixes = ctx.sources.flatMap(s => s.outputs);
  const bus = mixes[0].to;
  assert.equal(mixes.length, 176);
  assert.ok(mixes.every(m => m.to === bus));
  assert.deepEqual(bus.outputs.map(n => n.gain), [a.to, b.to]);
  for (const [i, source] of ctx.sources.entries())
    for (const mix of source.outputs) near(mix.gain.value, i % 2 ? 0 : 0.8 / 88);
  ctx.currentTime = 60;
  piano.sample();
  assert.deepEqual([...piano.active], [[1, 1], [3, 1]]);
  await change([4], []);
  assert.equal(ctx.sources.length, 176);
  assert.equal(ctx.gates.length, 3);
  assert.equal(bus.outputs.length, 3);
  for (const gate of ctx.gates) {
    assert.equal(gate.end, undefined);
    near(gate.offset.events.at(-1)[1], 1 / Math.sqrt(3));
  }
  ctx.currentTime = 120;
  await change([], [1]);
  near(a.end, 120.012);
  near(a.offset.events.at(-1)[1], 0);
  near(b.offset.events.at(-1)[1], Math.SQRT1_2);
  assert.equal(b.end, undefined);
  ctx.currentTime = a.end;
  a.onended();
  assert.equal(bus.outputs.length, 2);
  assert.ok(ctx.sources.every(s => s.outputs.length === 1 && s.end === undefined));
  assert.deepEqual([...piano.active.keys()], [3, 4]);
  await change([], [3, 4]);
  ctx.currentTime = b.end;
  b.onended();
  ctx.gates[2].onended();
  assert.equal(bus.outputs.length, 0);
  assert.ok(mixes.every(m => !m.outputs.length));
  assert.ok(ctx.sources.every(s => !s.outputs.length && s.end === ctx.currentTime));
  assert.equal(piano.active.size, 0);
  assert.equal(ctx.state, 'suspended');
});

test('mixed votes keep their own signed sums when a shared bus is released and rebuilt', async t => {
  const zeroSpectrum = new Map([[13, { mass: [1], real: [-0.6], imag: [0.8] }],
    [17, { mass: [1], real: [0.6], imag: [-0.8] }]]);
  const { contexts, piano } = instrument(t, { zeroSpectrum });
  const bank = {
    1: [{ label: 13 }], 2: [{ label: 13, weight: 2 }, { label: 13 }],
    3: [{ label: 13, weight: 3 }, { label: 17 }],
    4: [{ label: 13 }, { label: 17, weight: 3 }],
    5: [{ label: 13, weight: 0 }],
  };
  const change = (entered, exited) => piano.updateContacts({ entered, exited }, bank);
  await change([1, 2, 3, 4, 5], []);
  const [ctx] = contexts, [sine, cosine] = ctx.sources;
  assert.equal(ctx.gates.length, 4, 'zero mass cannot borrow a sounding route');
  for (const [source, level] of [[sine, -0.48], [cosine, 0.64]]) {
    assert.equal(source.outputs.length, 3);
    const [shared, a, b] = source.outputs;
    near(shared.gain.value, level);
    near(a.gain.value, level / 2);
    near(b.gain.value, -level / 2);
    assert.equal(a.to.gain, ctx.gates[2].to);
    assert.equal(b.to.gain, ctx.gates[3].to);
  }
  const bus = sine.outputs[0].to;
  await change([], [1, 2]);
  await change([1], []);
  ctx.gates[0].onended();
  ctx.gates[1].onended();
  assert.equal(bus.outputs.length, 1, 're-entry survives the earlier release');
  assert.equal(bus.to.gain, ctx.gates[4].to);
  await change([], [1]);
  ctx.gates[4].onended();
  assert.equal(bus.outputs.length, 0);
  assert.ok(ctx.sources.every(s => s.outputs.length === 2 && s.end === undefined));
  await change([2], []);
  assert.notEqual(sine.to.to, bus);
  assert.equal(sine.to.to, cosine.to.to);
  assert.equal(ctx.sources.length, 2, 'the two remaining mixed votes kept both carriers in phase');
});

test('motion adjusts the same running envelope without retriggering or changing phase', async t => {
  const { contexts, piano } = instrument(t);
  const track = circleContacts(), frame = { width: 200, height: 400, focusCircle: { pixels: 13 } };
  const move = x => piano.updateContacts(track(frame, [{ node: 1, x, y: 200, radius: 2 }]), { 1: votes });
  await move(80);
  assert.equal(contexts.length, 0);
  await move(87);
  const [ctx] = contexts, [gate] = ctx.gates;
  const signs = () => ctx.sources.map(s => s.to.gain.value);
  const original = signs();
  near(gate.offset.events.at(-1)[1], 0.25);
  ctx.currentTime = 0.006;
  await move(100);
  assert.deepEqual(gate.offset.events.at(-2), [0.006, 0.125]);
  near(gate.offset.events.at(-1)[1], 1);
  const edges = gate.offset.events.length;
  ctx.currentTime = 1;
  await move(100);
  assert.equal(gate.offset.events.length, edges, 'stationary bud needs no new automation');
  await move(113);
  near(gate.offset.events.at(-1)[1], 0.25);
  assert.deepEqual(signs(), original);
  assert.equal(ctx.gates.length, 1);
  assert.equal(piano.active.get(1), 1);
  ctx.currentTime = 1.006;
  await move(120);
  near(gate.offset.events.at(-2)[1], 0.625);
  near(gate.offset.events.at(-1)[1], 0);
  near(gate.end, 1.018);
  assert.equal(piano.active.size, 0);
});

test('actual phase sums can reinforce every key, cancel every key or sit in quadrature', async t => {
  const mass = new Float64Array(88).fill(1 / 88);
  const spectrum = new Map([[13, realRow(mass)],
    [17, { mass, real: mass.map(x => -x), imag: new Float64Array(88) }],
    [19, { mass, real: new Float64Array(88), imag: mass }]]);
  const { contexts, piano } = instrument(t, { zeroSpectrum: spectrum });
  const bank = { 1: [{ label: 13 }], 2: [{ label: 13 }], 3: [{ label: 17 }], 4: [{ label: 19 }] };
  await piano.updateContacts({ entered: [1], exited: [] }, bank);
  const [ctx] = contexts;
  ctx.currentTime = 1.23;
  await piano.updateContacts({ entered: [2, 3, 4], exited: [] }, bank);
  assert.equal(ctx.sources.length, 176);
  for (let i = 0; i < 88; i++) {
    const [s, c] = ctx.sources.slice(2 * i, 2 * i + 2);
    assert.equal(c.time, 0, 'the imaginary component has the same origin even when it enters later');
    assert.equal(c.frequency.value, s.frequency.value);
    const [a, inverse, quarter] = s.outputs.map(m => m.gain.value);
    assert.equal(s.outputs.length, 3);
    assert.equal(s.outputs[0].to.outputs.length, 2);
    near(a * s.outputs[0].to.outputs.length, 1.6 / 88);
    near(a + inverse, 0);
    near(quarter, 0);
    near(c.outputs[2].gain.value, a);
    near(Math.hypot(a + quarter, c.outputs[2].gain.value), a * Math.SQRT2);
  }
  const nulls = budVoices([...bank[1], ...bank[3]], spectrum);
  assert.equal(nulls.length, 88);
  assert.ok(nulls.every(n => n.level === 0 && n.contribution > 0));
});

test('two zero phases on one key can cancel before votes from another prime arrive', () => {
  const heights = [1000, 1000 + Math.PI];
  assert.equal(zeroRank(heights[0]), zeroRank(heights[1]));
  const data = projectPiano({ heights, offsets: [0, 1, 2], primes: [13], counts: [2], picks: [0, 0] });
  const rows = pianoRows([[13]], Buffer.from(data).toString('base64'));
  const [note] = budVoices([{ label: 13 }], rows);
  const [a, b] = heights.map(h => 1 / (0.25 + h * h));
  const expected = 0.8 * (a - b) / (a + b);
  assert.ok(Math.abs(note.sine - expected * Math.cos(1000)) < 1e-9);
  assert.ok(Math.abs(note.cosine - expected * Math.sin(1000)) < 1e-9);
  assert.ok(Math.abs(note.level - expected) < 1e-9);
  assert.ok(note.level < 0.003, 'do not renormalize a near-null');
  const invalid = Buffer.from(data);
  invalid.writeFloatLE(NaN, 4);
  assert.throws(() => pianoRows([[13]], invalid.toString('base64')), RangeError);
});

test('a pending audio resume uses the latest position and normalizes only held buds', async t => {
  const gate = Promise.withResolvers();
  const { contexts, piano } = instrument(t, undefined, gate.promise);
  const move = (entered, a, b) => piano.updateContacts({
    entered, exited: [], levels: new Map([[1, a], [2, b], [3, 1]]),
  }, { 1: votes, 2: votes });
  const first = move([1, 2], 1, 1);
  await move([], 0.2, 0.4);
  gate.resolve();
  await first;
  const [ctx] = contexts, [a, b] = ctx.gates;
  near(a.offset.events.at(-1)[1], 0.2);
  near(b.offset.events.at(-1)[1], 0.4);
  ctx.currentTime = 1;
  await move([], 1, 0.75);
  near(a.offset.events.at(-1)[1], 0.8);
  near(b.offset.events.at(-1)[1], 0.6);
  assert.equal(ctx.gates.length, 2);
});

test('every pitch is synthesized from the sum of its source contributions', async t => {
  const row = n => realRow(Float64Array.from({ length: 88 }, (_, i) => (n ? 88 - i : i + 1) / (44 * 89)));
  const spectrum = new Map([[13, row(0)], [101, row(1)], [179, row(1)]]);
  const { contexts, piano } = instrument(t, { zeroSpectrum: spectrum });
  await piano.play(7, votes);
  const [ctx] = contexts;
  assert.equal(ctx.sources.length, 88);
  const envelope = ctx.sources[0].to.to;
  for (const [i, source] of ctx.sources.entries()) {
    assert.equal(source.type, 'sine');
    near(source.frequency.value, bass(i));
    near(source.to.gain.value, 0.8 * (3 * (i + 1) + 5 * (88 - i)) / (8 * 44 * 89));
    assert.equal(source.to.to, envelope);
    near(source.time, 0.01);
    near(source.end, 4.01);
  }
  const events = envelope.gain.events;
  assert.deepEqual(events.map(([, level]) => level), [0, 1, 1, 0]);
  near(events[1][0] - events[0][0], 0.012);
  near(events[3][0] - events[2][0], 0.14);
});

test('touch pauses the audio clock and preserves held oscillators through release', async t => {
  const { contexts, piano } = instrument(t);
  piano.suspend();
  assert.equal(contexts.length, 0);
  await piano.updateContacts({ entered: [1], exited: [], levels: new Map([[1, 1]]) }, [[], votes]);
  const [ctx] = contexts;
  const voices = ctx.sources.slice();
  assert.ok(voices.length);
  piano.suspend();
  assert.equal(ctx.state, 'suspended');
  piano.unlock();
  assert.equal(ctx.state, 'running');
  assert.equal(contexts.length, 1);
  assert.deepEqual(ctx.sources, voices);
  assert.ok(piano.active.has(1));
});

test('blocked contacts never queue tones or color buds on unlock', async t => {
  const gate = Promise.withResolvers();
  const { contexts, piano } = instrument(t, undefined, gate.promise);
  const first = piano.play(1, votes);
  await piano.play(2, votes);
  assert.equal(piano.active.size, 0);
  piano.unlock();
  gate.resolve();
  await first;
  assert.equal(contexts[0].sources.length, 0);
  await piano.play(3, votes);
  await piano.play(4, votes);
  assert.equal(contexts[0].sources.length, 4);
  assert.deepEqual([...piano.active.keys()], [3, 4]);
});

test('synthesized chord reaches the output and excites the two-way fluid', async t => {
  const { contexts, piano, life } = instrument(t);
  assert.equal(contexts.length, 0);
  assert.equal(piano.sample(), undefined);
  await piano.play(1, votes);
  const [ctx] = contexts;
  assert.equal(ctx.sources.length, 2);
  assert.equal(ctx.sources[0].time, ctx.sources[1].time);
  for (const s of ctx.sources) {
    assert.equal(s.to.to.to, ctx.master);
    assert.equal(s.type, 'sine');
    near(s.end - s.time, 4);
  }
  assert.equal(ctx.master.to, ctx.analyser);
  assert.equal(ctx.analyser.to, ctx.destination);
  ctx.currentTime = 0.1;
  const sample = piano.sample();
  assert.ok(sample.power[90] > 0);
  assert.equal(piano.active.get(1), 1);
  const trace = { nodes: [{ parent: -1, position: [0, 0, 0] }, { parent: 0, position: [0.5, 0, 0] }],
    roots: 1, votes: [[], votes], limbs: [{}], weightUnit: 8 };
  const flow = rotationFlow(trace, { cells: 8, createResonance: budResonance });
  assert.ok(flow.advance(0.1, [0, 0, 0], undefined, sample));
  assert.ok(flow.offsets[3] > 0);
  assert.deepEqual([...flow.offsets.slice(0, 3)], [0, 0, 0]);
  ctx.currentTime = Math.max(...ctx.sources.map(s => s.end)) - 0.175;
  piano.sample();
  near(piano.active.get(1), 0.5);
  await piano.play(1, votes);
  ctx.sources.slice(0, 2).forEach(s => s.onended());
  assert.equal(piano.active.get(1), 1);
  ctx.sources.slice(2).forEach(s => s.onended());
  assert.equal(piano.active.size, 0);
  assert.equal(piano.sample(), undefined);
  assert.equal(ctx.state, 'suspended');
  life.abort();
  assert.equal(ctx.state, 'closed');
});

test('a hidden view discards deferred playback and never replays it when visible', async t => {
  const gate = Promise.withResolvers();
  const { contexts, doc, piano } = instrument(t, undefined, gate.promise);
  const pending = piano.play(4, votes);
  doc.hidden = true;
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(contexts[0].state, 'closed');
  doc.hidden = false;
  gate.resolve();
  await pending;
  assert.equal(contexts[0].sources.length, 0);
  assert.equal(piano.active.size, 0);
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
  assert.ok(Math.abs(rows.get(2).mass[87] - power(1) / (power(0) + power(1))) < 1e-10);
  assert.equal(rows.get(5).mass[0], 1);
  assert.ok(rows.get(7).mass[87] > 0 && rows.get(7).mass[87] < 1);
  const chord = budVoices([{ label: 5, partner: 7, weight: 3 }, { label: 5, weight: 1 }], rows);
  assert.deepEqual(chord.map(v => v.rank), [0]);
  const part = fn => 0.8 * [0, 2, 3].reduce((sum, i) => sum + power(i) * fn(heights[i]), 0) /
    (power(0) + power(2) + power(3));
  assert.ok(Math.abs(chord[0].sine - part(Math.cos)) < 1e-7);
  assert.ok(Math.abs(chord[0].cosine - part(Math.sin)) < 1e-7);
  assert.deepEqual(budVoices([{ label: 3 }], rows), []);
  const mix = budVoices([{ label: 5, weight: 3 }, { label: 2 }], rows);
  const first = mix.find(v => v.rank === 0);
  near(first.sine, 0.2 * (3 * rows.get(5).real[0] + rows.get(2).real[0]));
  near(first.cosine, 0.2 * (3 * rows.get(5).imag[0] + rows.get(2).imag[0]));
  near(mix.reduce((sum, v) => sum + v.contribution, 0), 4);
});

test('an exit during attack releases at the current level and re-entry survives old cleanup', async t => {
  const { piano, contexts } = instrument(t);
  const change = (entered, exited) => piano.updateContacts({ entered, exited }, { 1: votes });
  await change([1], []);
  const [ctx] = contexts, [first] = ctx.gates;
  ctx.currentTime = 0.006;
  await change([], [1]);
  assert.deepEqual(first.offset.events.at(-2), [0.006, 0.5]);
  near(first.end, 0.018);
  assert.equal(piano.active.size, 0);
  ctx.currentTime = 0.008;
  await change([1], []);
  ctx.currentTime = first.end;
  first.onended();
  assert.equal(ctx.gates.length, 2);
  assert.equal(ctx.gates[1].end, undefined);
  assert.equal(piano.active.get(1), 1);
  assert.ok(ctx.sources.every(s => s.end === undefined && s.outputs.length === 1));
});

test('a bud leaving before audio resumes is never heard and never cancels a later arrival', async t => {
  const gate = Promise.withResolvers();
  const { piano, contexts } = instrument(t, undefined, gate.promise);
  const change = (entered, exited) => piano.updateContacts({ entered, exited }, { 1: votes, 2: votes });
  const first = change([1], []);
  await change([2], [1]);
  gate.resolve();
  await first;
  assert.deepEqual([...piano.active.keys()], [2]);
  assert.equal(contexts[0].gates.length, 1);
});

test('a prediction uses only the winner’s combined zero note and never teaches itself', async t => {
  const input = [];
  const zeroSpectrum = new Map([[13, realRow([0.25, 0.75])], [101, realRow([0, 0, 1])]]);
  const { piano, contexts } = instrument(t, {
    zeroSpectrum, onInput(node) { input.push(node); return true; },
  });
  await piano.play(2, [{ label: 13 }, { label: 101 }]);
  const [ctx] = contexts;
  assert.equal(ctx.sources.length, 3);
  const next = { label: 13, node: 4, interval: 0.5, due: true };
  assert.ok(piano.answer(next));
  assert.equal(ctx.sources.length, 5);
  const [low, high] = ctx.sources.slice(3);
  assert.equal(low.to.to, high.to.to);
  assert.notEqual(low.to.to, ctx.sources[0].to.to);
  near(low.to.gain.value, 0.12);
  near(high.to.gain.value, 0.36);
  near(low.frequency.value, bass(0));
  near(high.frequency.value, bass(1));
  assert.deepEqual(input, [2]);
});

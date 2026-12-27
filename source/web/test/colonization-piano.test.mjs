import assert from 'node:assert/strict';
import test from 'node:test';
import { hertz } from '../src/chamber/voices.js';
import { orbit } from '../src/colonization/camera.js';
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

function instrument(t, inline = false) {
  const life = new AbortController(), requests = [], contexts = [];
  const doc = Object.assign(new EventTarget(), {
    defaultView: new EventTarget(),
    getElementById: () => inline ? { textContent: '{"33":"AQI=","25":"AQI="}' } : null,
  });
  const param = () => ({ setValueAtTime() {}, linearRampToValueAtTime() {} });
  const node = () => ({ connect(to) { this.to = to; }, disconnect() { this.to = null; } });
  class Context {
    currentTime = 0;
    sampleRate = 40960;
    destination = node();
    sources = [];
    constructor() { contexts.push(this); }
    async resume() { this.state = 'running'; }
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
  return { life, doc, requests, contexts, piano: budPiano(doc, life.signal, () => {}) };
}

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
    assert.equal(s.to.to, ctx.master);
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

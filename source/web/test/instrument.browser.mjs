import assert from 'node:assert/strict';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createStaticServer } from '../server.mjs';

const { chromium } = await import(pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE)).href);
const server = createStaticServer(undefined, async () => ({ date: '2026-01-07', count: 1 }));
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;

let sequence = 0;
async function call(name, args = {}, rejected = false) {
  const id = ++sequence;
  const response = await fetch(origin + '/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-11-25',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }),
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(response.status, 200);
  const reply = await response.json();
  assert.equal(reply.id, id);
  assert.equal(reply.result.isError, rejected, name);
  const data = reply.result.structuredContent;
  if (!rejected && name !== 'open_instrument') assert.equal(data.status, 'acknowledged', name);
  return data;
}

function monitor() {
  // Freeze civil time only. Playback, workers and rendering use real time.
  const NativeDate = Date;
  const midnight = +new NativeDate(2026, 0, 8);
  window.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [midnight])); }
    static now() { return midnight; }
  };

  // Follow the sampled root through decoding. The last bend returns to
  // the exact key, independently of the player's diagnostic state.
  const roots = new WeakMap(), rates = new WeakMap();
  const bytes = Response.prototype.arrayBuffer;
  Response.prototype.arrayBuffer = async function (...args) {
    const data = await bytes.apply(this, args);
    const root = this.url.match(/\/piano\/(\d+)\.mp3$/);
    if (root) roots.set(data, Number(root[1]));
    return data;
  };
  const decode = BaseAudioContext.prototype.decodeAudioData;
  BaseAudioContext.prototype.decodeAudioData = async function (data, ...args) {
    const buffer = await decode.call(this, data, ...args);
    if (roots.has(data)) roots.set(buffer, roots.get(data));
    return buffer;
  };
  const ramp = AudioParam.prototype.linearRampToValueAtTime;
  AudioParam.prototype.linearRampToValueAtTime = function (rate, time) {
    rates.set(this, rate);
    return ramp.call(this, rate, time);
  };
  window.notes = [];
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (when, ...args) {
    const result = start.call(this, when, ...args);
    const midi = roots.get(this.buffer) + 12 * Math.log2(rates.get(this.playbackRate));
    window.notes.push({ when, midi, channels: this.buffer.numberOfChannels });
    return result;
  };
}

async function sounding(page, prime) {
  const handle = await page.waitForFunction(p => {
    const state = document.querySelector('locus-stage').inputState;
    if (!state.running || state.prime !== p || !state.levels[p % 88]) return;
    const { mode, primes, levels, when, turn, progress, geometry } = state;
    const notes = window.notes.filter(note => note.when === when);
    const active = [...levels.keys()].filter(i => levels[i] > 0);
    return { mode, primes, active, when, turn, progress, geometry, notes };
  }, prime);
  const state = await handle.jsonValue();
  await handle.dispose();
  const { mode, primes, active, turn, progress, geometry, notes } = state;
  assert.equal(mode, 'step');
  assert.deepEqual(primes, [prime]);
  assert.deepEqual(active, [prime % 88]);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].channels, 2);
  assert.ok(Math.abs(notes[0].midi - (21 + prime % 88)) < 1e-6);
  assert.equal(geometry.marks.length, 1);
  const mark = geometry.marks[0];
  assert.equal(mark.prime, prime);
  assert.equal(mark.rank, prime % 88);
  assert.ok([mark.x, mark.y, mark.z].every(Number.isFinite) && mark.z > 0);
  assert.ok(Math.abs(geometry.roll - 2 * Math.PI * ((turn + progress) % 88) / 88) < 1e-8);
  assert.ok(Math.abs(geometry.travel - (0.5 - progress)) < 1e-8);
  return state;
}

let browser;
try {
  const { url, session } = await call('open_instrument');
  const control = (name, args, rejected) => call(name, { session, ...args }, rejected);
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 640, height: 480 }, reducedMotion: 'no-preference' });
  const errors = [], external = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const request = new URL(route.request().url());
    if (request.origin === origin) return route.continue();
    external.push(request.hostname);
    return route.abort();
  });
  await page.addInitScript(monitor);
  await Promise.all([page.waitForRequest(origin + '/instrument'), page.goto(url)]);
  const play = page.getByRole('button', { name: 'Play', exact: true });
  await play.waitFor();
  assert.ok(page.url() === origin + '/?instrument', 'the private fragment was cleared');
  assert.equal(await page.locator('script[src*="googletagmanager"]').count(), 0);
  const initial = await control('get_state');
  assert.equal(initial.running, false);
  assert.equal(initial.mode, 'day');
  assert.equal(initial.prime, 2);

  await control('select_prime', { prime: 89 });
  await control('select_prime', { prime: 91 }, true);
  const cue = await control('get_state');
  assert.equal(cue.mode, 'step');
  assert.equal(cue.running, false);
  assert.equal(cue.prime, 89);
  assert.equal(cue.next, 97);
  assert.deepEqual(cue.primes, [89]);
  assert.deepEqual(cue.keys, [1]);
  assert.equal(await page.evaluate(() => window.notes.length), 0, 'only a local gesture can enable audio');

  await play.click();
  const first = await sounding(page, 89);
  const queued = await control('next_prime');
  assert.equal(queued.prime, 97);
  assert.deepEqual(queued.keys, [9]);
  const next = await sounding(page, 97);
  assert.ok(next.when > first.when);
  assert.equal(next.turn, first.turn + 1);
  const paused = await control('pause');
  assert.equal(paused.running, false);
  assert.equal(paused.prime, 97);
  await play.waitFor();
  assert.equal(await page.evaluate(() => window.notes.length), 2, 'no extra notes in step mode');
  await control('follow_day');
  const day = await control('get_state');
  assert.equal(day.mode, 'day');
  assert.equal(day.prime, 2);
  assert.equal(day.running, false);
  assert.deepEqual(day.primes, initial.primes);
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  console.log('Verified paired MCP selection, single-note playback, 3D rotation, pause and return to the day.');
} finally {
  server.closeAllConnections();
  await Promise.all([browser?.close(), new Promise(resolve => server.close(resolve))]);
}

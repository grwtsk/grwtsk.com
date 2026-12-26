import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createStaticServer } from '../server.mjs';
import { keyLevels } from '../src/chamber/meter.js';
import { checkpoints } from '../src/chamber/score/apertures.js';
import { durationForGap } from '../src/chamber/score/transport.js';

// The workflow installs this verification tool outside the application.
const modulePath = process.env.PLAYWRIGHT_MODULE;
assert.ok(modulePath, 'Set PLAYWRIGHT_MODULE to the installed playwright-core/index.mjs');
const { chromium } = await import(pathToFileURL(resolve(modulePath)).href);
const output = resolve(process.env.LAYOUT_ARTIFACT_DIR ?? '.layout-check');
mkdirSync(output, { recursive: true });
const sampleTraffic = { date: '2026-12-01', count: 21 };
const server = createStaticServer(undefined, async () => sampleTraffic).listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const screens = [
  { name: 'desktop', viewport: { width: 1440, height: 900 } },
  { name: 'mobile', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  { name: 'landscape', viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true },
];

// The production detector gets only the spectrum. Check its complete
// 88-cell window with independent trial division inside the test.
function primesAt(p) {
  const primes = [];
  candidate: for (let q = Math.max(2, p - 44); q < p + 44 && q <= 827_969; q++) {
    for (let d = 2; d * d <= q; d++) if (q % d === 0) continue candidate;
    primes.push(q);
  }
  return primes;
}

function monitorChamber() {
  // The instrument draws its labels and linework directly on the canvas.
  // Keep only the current paint so queued frames cannot satisfy these tests.
  const proto = CanvasRenderingContext2D.prototype;
  const clear = proto.clearRect, stroke = proto.stroke, label = proto.fillText, arc = proto.arc;
  proto.clearRect = function (...args) {
    if (this.canvas.isConnected)
      window.paint = { labels: [], thickest: 0, strokes: 0, radius: 0, marks: [] };
    return clear.apply(this, args);
  };
  proto.stroke = function (...args) {
    if (this.canvas.isConnected) {
      window.paint.strokes++;
      window.paint.thickest = Math.max(window.paint.thickest, this.lineWidth);
    }
    return stroke.apply(this, args);
  };
  proto.arc = function (x, y, r, ...args) {
    if (this.canvas.isConnected) {
      if (x === 0 && y === 0) window.paint.radius = r;
      else if (Math.abs(Math.hypot(x, y) - window.paint.radius) < 1e-6)
        window.paint.marks.push((88 + 88 * Math.atan2(x, -y) / (2 * Math.PI)) % 88);
    }
    return arc.call(this, x, y, r, ...args);
  };
  proto.fillText = function (text, x, y, ...args) {
    if (this.canvas.isConnected) {
      const transform = this.getTransform(), box = this.measureText(text);
      const start = transform.transformPoint({ x: x - box.actualBoundingBoxLeft, y: y - box.actualBoundingBoxAscent });
      const end = transform.transformPoint({ x: x + box.actualBoundingBoxRight, y: y + box.actualBoundingBoxDescent });
      window.paint.labels.push({ text: String(text), left: start.x, top: start.y, right: end.x, bottom: end.y });
    }
    return label.call(this, text, x, y, ...args);
  };
}

function verifyChamber({ screen, primes, seconds, paint }) {
  const time = new Date(Math.floor(seconds) * 1000).toISOString().slice(11, 19);
  const { width, height } = screen;
  const { labels, thickest, radius, strokes, marks } = paint;
  assert.ok(labels.some(({ text }) => text === time), 'clock reads ' + time);
  const sounding = labels.filter(({ text }) => /^\d+ · [A-G]/.test(text));
  assert.deepEqual(sounding.map(({ text }) => parseInt(text, 10)).sort((a, b) => a - b),
    primes, 'each sounding prime appears once');
  const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  for (const prime of primes) {
    const key = prime % 88, midi = key + 21;
    const note = names[midi % 12] + (Math.floor(midi / 12) - 1);
    assert.ok(sounding.some(label => label.text === prime + ' · ' + note), 'sounding note ' + note);
    assert.ok(marks.some(mark => Math.abs(mark - key) < 1e-6), 'prime position ' + prime);
  }
  // Older turns may extend past the viewport. Keep the present readable.
  for (const { left, right, top, bottom, text } of [...sounding, labels.find(label => label.text === time)])
    assert.ok(left >= 0 && right <= width && top >= 0 && bottom <= height, 'offscreen label ' + text);
  assert.ok(Math.abs(radius - Math.min(width, height) / (1 + Math.sqrt(5))) < 1e-6,
    'the present turn fits the canvas at 1/φ');
  assert.ok(strokes > 250, 'spectral lines extend beyond the clock ticks and prime marks');
  assert.ok(thickest > 0 && thickest <= 2, 'thin chamber lines, maximum ' + thickest);
}

async function verifyFooter(page, footer, dark, playing = false) {
  const { width, height } = page.viewportSize();
  const bar = width <= 560 ? 62 : 80;
  assert.deepEqual(await footer.boundingBox(), { x: 0, y: height - bar, width, height: bar });
  const logo = footer.locator('.footer-logo');
  assert.deepEqual(await logo.boundingBox(), {
    x: (width - 48) / 2,
    y: height - (bar + 48) / 2,
    width: 48,
    height: 48,
  });
  const sprite = await logo.evaluate((mark) => {
    const style = getComputedStyle(mark, '::before');
    return [style.backgroundImage, style.backgroundPositionX, style.transform, style.clipPath];
  });
  assert.match(sprite[0], /\.webp/);
  // The pre-centered full disk uses the opposite frame during playback.
  assert.equal(sprite[1], dark !== playing ? '0%' : '100%');
  assert.equal(sprite[2], playing ? 'none' : 'matrix(1, 0, 0, 1, -5, 0)');
  assert.equal(sprite[3], 'circle(38%)', 'clip the outer ring in both logo frames');
  const documentSize = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    document.documentElement.scrollHeight,
  ]);
  assert.deepEqual(documentSize, [width, height]);
  return height - bar;
}

async function verifyPlayer(page, dark, playing) {
  const app = page.locator('main > zero-locus-app[data-ready]');
  const action = playing ? 'Pause' : 'Play';
  await app.getByRole('button', { name: action, exact: true }).waitFor();
  assert.equal(await app.innerText(), '');
  assert.equal(await app.locator('canvas').count(), 1);
  assert.equal(await app.locator('canvas').getAttribute('aria-label'), 'Unknown');
  assert.equal(
    await page
      .locator(
        'a[href], button, input, select, textarea, [role=button], [role=slider], score-transport, layer-controls',
      )
      .count(),
    1,
  );
  const button = app.locator('.dock button[data-action=play]');
  assert.equal(await button.getAttribute('aria-label'), action);
  assert.equal(await button.evaluate((el) => el.hasAttribute('data-playing')), playing);
  const height = await verifyFooter(page, app.locator('.dock'), dark, playing);
  assert.deepEqual(await app.locator('canvas').boundingBox(), {
    x: 0,
    y: 0,
    width: page.viewportSize().width,
    height,
  });
  const background = dark ? 'rgb(30, 30, 30)' : 'rgb(255, 255, 255)';
  for (const selector of ['html', 'body', 'main', 'zero-locus-app']) {
    assert.equal(
      await page.locator(selector).evaluate((el) => getComputedStyle(el).backgroundColor),
      background,
    );
  }
  const state = await app.locator('locus-stage').evaluate((stage) => {
    const current = stage.inputState;
    const { width, height } = stage.querySelector('canvas');
    const { ordinates, trace, ranks, ...view } = current;
    const coverage = trace.bins.reduce((total, count) => total + count, 0);
    const ordered = ordinates.every((value, i) => value > 0 && value < view.height &&
      (!i || ordinates[i - 1] <= value));
    return { ...view, coverage, ordered, rankCount: ordinates.length,
      levels: Array.from(view.levels), ranks: Array.from(ranks),
      localSeconds: window.dayTime() % 86400, screen: { width, height }, paint: window.paint };
  });
  assert.equal(state.inputCount, 0);
  assert.equal(state.running, playing);
  assert.ok(checkpoints.some(([height, count]) => height === state.height && count === state.count));
  assert.ok([6, 9, 13, 19].includes(state.bits));
  assert.ok(state.prime >= 2 && state.prime <= state.cursor && state.cursor <= state.next);
  assert.equal(state.modes, state.count);
  assert.equal(state.traceCount, state.modes, 'every rank reaches the spectral trace');
  assert.equal(state.traceBins, 2048);
  assert.ok(state.ordered);
  assert.equal(state.rankCount, state.modes);
  assert.equal(state.coverage, state.modes);
  assert.deepEqual(state.primes, primesAt(state.prime));
  assert.equal(state.voiceCount, state.primes.length);
  assert.equal(state.levels.length, 88);
  assert.ok(state.levels.every(value => Number.isFinite(value) && value >= 0));
  assert.ok(state.levels.every((value, key) => value === 0 || state.primes.some(q => q % 88 === key)));
  if (playing) {
    const difference = Math.abs(state.seconds - state.localSeconds);
    assert.ok(Math.min(difference, 86400 - difference) < 0.25,
      `local clock ${state.localSeconds}s, displayed ${state.seconds}s`);
  }
  assert.equal(state.ranks.length, state.count);
  assert.ok(state.modes > 1000, 'opening aperture must reach both outputs in full');
  assert.ok(state.ranks.every((rank, i) => rank === i));
  if (state.cursor === 2) assert.deepEqual([state.prime, state.next], [2, 3]);
  verifyChamber(state);
  return state;
}

async function verifyResize(page, viewport, dark, paused) {
  await page.setViewportSize(viewport);
  await page.waitForFunction(() => {
    const canvas = document.querySelector('locus-stage canvas');
    const dpr = Math.min(devicePixelRatio, 3);
    return canvas.width === Math.round(canvas.clientWidth * dpr) &&
      canvas.height === Math.round(canvas.clientHeight * dpr);
  });
  const resized = await verifyPlayer(page, dark, false);
  assert.equal(resized.cursor, paused.cursor);
  assert.deepEqual(resized.levels, paused.levels, 'a paused redraw must hold the measured chord');
  assert.deepEqual(resized.primes, paused.primes);
  assert.notEqual(resized.screen.width, paused.screen.width, 'redraw on orientation change');
  return resized;
}

// Hold local midnight until the user presses Play. Leave Web Audio and the
// monotonic clock alone so decoding and scheduling still run in real time.
function localClock() {
  const NativeDate = Date;
  const midnight = +new NativeDate(2026, 0, 8);
  let origin;
  window.dayTime = () => origin == null ? 0 : (performance.now() - origin) / 1000;
  window.jumpTo = seconds => { origin = performance.now() - 1000 * seconds; };
  window.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [Date.now()])); }
    static now() { return midnight + Math.floor(1000 * window.dayTime()); }
  };
  window.addEventListener('click', event => {
    if (origin == null && event.target.closest('button[data-action=play]')) window.jumpTo(0);
  }, true);
}

function monitorAudio() {
  // Follow each recording from its URL through decode, independently of the
  // player's pitch map. Several notes may share one recorded root.
  const roots = new WeakMap();
  const bytes = Response.prototype.arrayBuffer;
  Response.prototype.arrayBuffer = async function (...args) {
    const data = await bytes.apply(this, args);
    const piano = this.url.match(/\/piano\/(\d+)\.mp3$/);
    if (piano) roots.set(data, Number(piano[1]));
    return data;
  };
  const decode = BaseAudioContext.prototype.decodeAudioData;
  BaseAudioContext.prototype.decodeAudioData = async function (data, ...rest) {
    const result = await decode.call(this, data, ...rest);
    if (roots.has(data)) roots.set(result, roots.get(data));
    return result;
  };
  const start = AudioBufferSourceNode.prototype.start;
  const connect = AudioBufferSourceNode.prototype.connect;
  const gains = new WeakMap(), curves = new WeakMap(), records = new WeakMap();
  AudioBufferSourceNode.prototype.connect = function (target, ...args) {
    if (target instanceof GainNode) gains.set(this, target.gain);
    return connect.call(this, target, ...args);
  };
  for (const method of ['setValueAtTime', 'linearRampToValueAtTime']) {
    const schedule = AudioParam.prototype[method];
    AudioParam.prototype[method] = function (value, time) {
      if (!curves.has(this)) curves.set(this, []);
      curves.get(this).push({ value, time, ramp: method === 'linearRampToValueAtTime' });
      return schedule.call(this, value, time);
    };
  }
  // Read each recording once. Retain the four-second dynamic peaks for the
  // headroom check and the 12.5 ms energy windows for the live dial check.
  window.meters = {};
  function peaks(buffer) {
    if (!records.has(buffer)) {
      const slot = 4 * buffer.sampleRate;
      const levels = Array(Math.round(buffer.length / slot)).fill(0);
      const width = Math.round(buffer.sampleRate / 80);
      const power = Array(Math.ceil(buffer.length / width)).fill(0);
      const samples = new Float32Array(buffer.length);
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        buffer.copyFromChannel(samples, c);
        for (let i = 0; i < power.length; i++) {
          const start = i * width, end = Math.min(samples.length, start + width);
          let peak = 0, sum = 0;
          for (let j = start; j < end; j++) {
            peak = Math.max(peak, Math.abs(samples[j]));
            sum += samples[j] ** 2;
          }
          const index = Math.floor(start / slot);
          levels[index] = Math.max(levels[index], peak);
          power[i] += sum / ((end - start) * buffer.numberOfChannels);
        }
      }
      window.meters[roots.get(buffer)] = { power, duration: buffer.duration, rate: buffer.sampleRate / width };
      records.set(buffer, levels);
    }
    return records.get(buffer);
  }
  window.scheduled = [];
  AudioBufferSourceNode.prototype.start = function (when, offset = 0, ...rest) {
    const result = start.call(this, when, offset, ...rest);
    const { numberOfChannels: channels, duration } = this.buffer;
    const gain = curves.get(gains.get(this));
    if (window.scheduled.at(-1)?.when !== when) window.scheduled.push({ when, notes: [] });
    window.scheduled.at(-1).notes.push({
      root: roots.get(this.buffer), offset, channels, duration, peak: peaks(this.buffer)[Math.floor(offset / 4)],
      curve: curves.get(this.playbackRate), level: Math.max(...gain.map(point => point.value)),
      attack: gain[1].time - when, release: gain.at(-1).time - gain.at(-2).time, end: gain.at(-1).time,
    });
    return result;
  };
}

async function verifyMeter(page) {
  // Rebuild the sounding chord from the nodes that reached the browser.
  // Check that lookahead, sample offsets, key wrapping and bends agree.
  const snapshot = await page.waitForFunction(() => {
    const stage = document.querySelector('locus-stage');
    const { when, elapsed, levels, prime, primes, seconds } = stage.inputState;
    const chord = window.scheduled.find(chord => chord.when === when);
    if (!chord || !(elapsed > 0.03 && elapsed < 0.3) || !levels.some(value => value > 0)) return;
    const { width, height } = stage.querySelector('canvas');
    return { ...chord, levels: Array.from(levels), elapsed, prime, primes, meters: window.meters,
      seconds, screen: { width, height }, paint: window.paint };
  });
  const capture = await snapshot.jsonValue();
  await snapshot.dispose();
  verifyChamber(capture);
  const { notes, when, elapsed, levels, prime, primes, meters } = capture;
  assert.deepEqual(primes, primesAt(prime));
  // Reconstruct each MIDI base from the actual decoded root and the final
  // unbent sample rate. No additional pitches may sound between the primes.
  const keys = notes.map(({ root, curve }) => {
    const key = root + 12 * Math.log2(curve.at(-1).value);
    assert.ok(Math.abs(key - Math.round(key)) < 1e-6);
    return Math.round(key);
  });
  assert.deepEqual(keys.sort((a, b) => a - b), primes.map(q => 21 + q % 88).sort((a, b) => a - b));
  const expected = keyLevels(notes.map(({ curve, root, end, ...note }) => {
    assert.ok(meters[root] && Number.isInteger(root));
    return { ...note, root, meter: meters[root], remaining: end - when, rate: curve[0].value,
      bends: curve.slice(1).map(point => ({ rate: point.value, time: point.time - when })) };
  }), elapsed);
  const peak = Math.max(...expected);
  assert.ok(peak > 0);
  levels.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < peak * 1e-5,
    'displayed energy must match the scheduled piano at key ' + i));
}

function verifyAudio(chords, piano = true) {
  assert.ok(chords.length >= 3, 'scheduled successive crossings');
  const tick = durationForGap(1);
  let bent = false, shifted = false, dynamics = false;
  for (const [i, { when, notes }] of chords.entries()) {
    const previous = chords[i - 1];
    const onTime = previous && Math.abs(when - previous.notes[0].end) < 1e-6;
    assert.ok(notes.length > 0 && notes.length <= 88);
    if (new Set(notes.map(note => note.level)).size > 1) dynamics = true;
    let peak = 0;
    for (const event of notes) {
      assert.equal(event.channels, piano ? 2 : 1);
      assert.ok(event.peak > 0 && event.level >= 0);
      peak += event.peak * event.level;
      assert.ok(Math.abs(event.duration - (piano ? 12 : 4)) < 0.1, 'instrument recording length');
      assert.ok(event.offset >= 0 && event.offset < event.duration);
      // A cold worker can join a chord partway through its sample.
      if (onTime) assert.equal(event.offset % 4, 0, 'begin on a dynamic boundary');
      const { curve } = event;
      assert.ok(curve.length && !curve[0].ramp && curve[0].time === when, 'initial pitch');
      for (const [k, point] of curve.entries()) {
        assert.ok(Number.isFinite(point.value) && point.value > 0);
        assert.ok(Math.abs(12 * Math.log2(point.value)) <= 2.501, 'bounded pitch bend');
        if (k && point.ramp) {
          assert.ok(point.time >= curve[k - 1].time);
          if (Math.abs(point.value - curve[0].value) > 1e-5) bent = true;
        }
      }
    }
    assert.ok(peak > 0 && peak < 1, 'even fully aligned sample peaks leave headroom');
    if (previous) {
      assert.ok(previous.notes.every(note => note.end <= when + 1e-6), 'no overlapping chords');
      const spacing = when - previous.when;
      if (i > 1 && Math.abs(spacing - Math.round(spacing / tick) * tick) > 1e-4) shifted = true;
    }
  }
  assert.ok(bent, 'the aperture moves the pitch during a strike');
  assert.ok(shifted, 'crossings move off the uniform tick grid');
  assert.ok(dynamics, 'independent dynamics');
}

let browser;
try {
  browser = await chromium.launch({ headless: true });
  for (const { name, ...config } of screens) {
    const startsDark = name === 'mobile';
    const page = await browser.newPage({ ...config, timezoneId: 'Asia/Kathmandu', colorScheme: startsDark ? 'dark' : 'light' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error' || /content security policy/i.test(message.text()))
        errors.push(message.text());
    });
    await page.route('https://**/*', (route) =>
      route.fulfill({ contentType: 'application/javascript', body: '' }),
    );

    await page.addInitScript(localClock);
    await page.addInitScript(monitorAudio);
    await page.addInitScript(monitorChamber);
    const modules = new Map();
    const spectrum = [];
    const piano = [];
    function observe(req, res) {
      const path = new URL(req.url, origin).pathname;
      if (path.startsWith('/spectrum/')) spectrum.push(path);
      if (path.startsWith('/piano/') && path.endsWith('.mp3')) piano.push(path);
      if (path === '/affine.wasm') res.once('finish', () => modules.set('wasm', res.statusCode));
      if (/\/frame\.worker(?:-[\w-]+)?\.js$/.test(path))
        res.once('finish', () => modules.set('frame.worker', res.statusCode));
      if (/\/spectral\.worker(?:-[\w-]+)?\.js$/.test(path))
        res.once('finish', () => modules.set('spectral.worker', res.statusCode));
    }
    server.on('request', observe);
    await page.goto(origin);
    const app = page.locator('main > zero-locus-app[data-ready]');
    const logo = app.locator('button[data-action=play]');
    const activate = () => (config.hasTouch ? logo.tap() : logo.click());
    const advanced = (from) =>
      page.waitForFunction((x) => document.querySelector('locus-stage').inputState?.cursor > x, from);
    await app.getByRole('button', { name: 'Play', exact: true }).waitFor();
    await page.waitForFunction(() => {
      const stage = document.querySelector('locus-stage');
      return stage.getAttribute('aria-busy') !== 'true' && stage.inputState?.modes > 0;
    });
    await page.waitForFunction(() => performance.getEntriesByType('resource')
      .filter(entry => entry.name.includes('/piano/')).length >= 23);
    assert.equal(piano.length, 23, 'preload every root before playing the local primes');
    for (const dark of [startsDark, !startsDark]) {
      await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
      await page.waitForFunction(expected =>
        document.querySelector('zero-locus-app').hasAttribute('data-dark') === expected, dark);
      assert.equal((await verifyPlayer(page, dark, false)).cursor, 2);
      await page.screenshot({ path: join(output, name + (dark ? '-dark.png' : '-home.png')) });
    }

    await page.keyboard.press('Tab');
    assert.ok(await logo.evaluate((el) => document.activeElement === el));
    await logo.blur();
    // The drawing has no controls, even when the pointer crosses a former handle.
    const dark = !startsDark;
    const canvas = app.locator('canvas');
    const before = await canvas.evaluate((el) => el.toDataURL());
    const { width, height } = config.viewport;
    await page.mouse.move(width / 2, height / 2);
    await page.mouse.down();
    await page.mouse.move(width / 3, height / 3);
    await page.mouse.up();
    await page.mouse.wheel(0, -300);
    for (const key of ['ArrowRight', 'd', 'r', 's']) await page.keyboard.press(key);
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    assert.equal((await verifyPlayer(page, dark, false)).cursor, 2);
    assert.ok(
      before === (await canvas.evaluate((el) => el.toDataURL())),
      'pointer, wheel and shortcuts must not steer the player',
    );

    await activate();
    await advanced(3);
    await page.waitForFunction(() => window.scheduled.length >= 5);
    await verifyPlayer(page, dark, true);
    assert.ok(before !== (await canvas.evaluate((el) => el.toDataURL())), 'playback must move the drawing');
    verifyAudio(await page.evaluate(() => window.scheduled.slice(0, 5)));
    await verifyMeter(page);
    await page.mouse.move(2, 2);
    await page.screenshot({ path: join(output, name + '-playing.png') });
    await activate();
    const paused = await verifyPlayer(page, dark, false);
    const turned = await verifyResize(page, { width: height, height: width }, dark, paused);
    await verifyResize(page, config.viewport, dark, turned);
    await page.evaluate(() => {
      window.scheduled.length = 0;
      window.jumpTo(90);
    });
    await page.waitForFunction(() => document.querySelector('locus-stage').inputState.seconds >= 90);
    const idle = await verifyPlayer(page, dark, false);
    assert.deepEqual(idle.levels, paused.levels, 'the hand keeps time while the paused chord stays still');
    await logo.focus();
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.scheduled.length >= 5 &&
      document.querySelector('locus-stage').inputState?.seconds >= 90);
    const resumed = await verifyPlayer(page, dark, true);
    assert.ok(resumed.cursor > paused.cursor, 'resume at local time after a clock jump');
    await verifyMeter(page);
    await logo.blur();
    await page.keyboard.press('Space');
    await verifyPlayer(page, dark, false);
    verifyAudio(await page.evaluate(() => window.scheduled.slice(0, 5)));
    if (name === 'desktop') {
      // Pass local midnight with the clock ticking and the chord paused.
      // Rejoin the first block without forcing a six-million-rank cold scan.
      await page.evaluate(() => { window.scheduled.length = 0; window.jumpTo(86_397); });
      await page.waitForFunction(() => document.querySelector('locus-stage').inputState.seconds >= 86_397);
      const last = await verifyPlayer(page, dark, false);
      await page.waitForFunction(() => document.querySelector('locus-stage').inputState.seconds < 5);
      const first = await verifyPlayer(page, dark, false);
      assert.deepEqual(first.levels, last.levels, 'midnight changes the clock without unpausing');
      await activate();
      await page.waitForFunction(() => window.scheduled.length >= 3 &&
        document.querySelector('locus-stage').inputState?.prime < 100);
      const joined = await verifyPlayer(page, dark, true);
      assert.ok(joined.prime < last.prime && joined.seconds < 10);
      await verifyMeter(page);
      await activate();
    }
    assert.deepEqual(
      piano.sort(),
      Array.from({ length: 23 }, (_, i) => '/piano/' + Math.min(108, 21 + 4 * i) + '.mp3').sort(),
      'each recording loads once across play and resume',
    );

    assert.deepEqual(errors, [], name + ' browser errors: ' + errors.join('\n'));
    assert.equal(await page.evaluate(() => localStorage.getItem('prime-cursor.chamber.v9')), null);
    for (const id of ['wasm', 'spectral.worker', 'frame.worker'])
      assert.equal(modules.get(id), 200, id);
    assert.deepEqual(
      spectrum.sort(),
      Array.from({ length: 6 }, (_, i) => '/spectrum/freq-0' + i + '.bin'),
    );
    server.off('request', observe);
    await page.close();
  }
  // Bad sample data must not block the first play or silence the underlying score.
  {
    const page = await browser.newPage({ viewport: screens[0].viewport });
    const errors = [];
    let attempts = 0;
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(localClock);
    await page.addInitScript(monitorAudio);
    await page.addInitScript(monitorChamber);
    await page.route('https://**/*', (route) => route.fulfill({ contentType: 'application/javascript', body: '' }));
    await page.route('**/piano/*.mp3', (route) => {
      attempts++;
      return route.fulfill({ contentType: 'audio/mpeg', body: 'broken sample' });
    });
    await page.goto(origin);
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('locus-stage').inputState?.cursor > 3);
    await page.waitForFunction(() => window.scheduled.length >= 5);
    await verifyPlayer(page, false, true);
    assert.ok(attempts > 0);
    verifyAudio(await page.evaluate(() => window.scheduled.slice(0, 5)), false);
    assert.deepEqual(errors, []);
    await page.close();
  }
  for (const { viewport } of screens.slice(0, 2)) {
    const page = await browser.newPage({ viewport, javaScriptEnabled: false, colorScheme: 'dark' });
    await page.route('https://**/*', (route) => route.abort());
    await page.goto(origin);
    assert.equal(await page.locator('main > zero-locus-app:empty').count(), 1);
    assert.equal(await page.locator('button, input').count(), 0);
    await verifyFooter(page, page.locator('footer'), true);
    for (const selector of ['body', 'main', 'footer']) {
      assert.equal(
        await page.locator(selector).evaluate((el) => getComputedStyle(el).backgroundColor),
        'rgb(30, 30, 30)',
      );
    }
    await page.close();
  }
  console.log(
    'Verified the helical trace, labels, audible prime pitches, midnight wrap, resize, footer and fallbacks.',
  );
} finally {
  if (browser) await browser.close();
  await new Promise((resolve) => server.close(resolve));
}

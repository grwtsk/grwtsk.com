import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createStaticServer } from '../server.mjs';
import { checkpoints } from '../src/chamber/score/apertures.js';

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
    return { ...current, ranks: Array.from(current.ranks) };
  });
  assert.equal(state.inputCount, 0);
  assert.equal(state.running, playing);
  assert.ok(checkpoints.some(([height, count]) => height === state.height && count === state.count));
  assert.ok([6, 9, 13, 19].includes(state.bits));
  assert.ok(state.prime >= 2 && state.prime <= state.cursor && state.cursor <= state.next);
  assert.equal(state.modes, state.count);
  assert.equal(state.ranks.length, state.count);
  assert.ok(state.modes > 1000, 'opening aperture must reach both outputs in full');
  assert.ok(state.ranks.every((rank, i) => rank === i));
  if (state.cursor === 2) assert.deepEqual([state.prime, state.next], [2, 3]);
  return state.cursor;
}

// Inspect the actual scheduled audio without replacing the clock or decoder.
function monitorAudio() {
  const start = AudioBufferSourceNode.prototype.start;
  const connect = AudioNode.prototype.connect;
  const ramp = AudioParam.prototype.linearRampToValueAtTime;
  const routes = new WeakMap(), firstRamp = new WeakMap();
  AudioNode.prototype.connect = function (dest, ...rest) {
    routes.set(this, dest);
    return connect.call(this, dest, ...rest);
  };
  AudioParam.prototype.linearRampToValueAtTime = function (level, time) {
    if (!firstRamp.has(this)) firstRamp.set(this, { level, time });
    return ramp.call(this, level, time);
  };
  window.scheduled = [];
  AudioBufferSourceNode.prototype.start = function (when, offset = 0, ...rest) {
    const result = start.call(this, when, offset, ...rest);
    const { numberOfChannels: channels, sampleRate, duration } = this.buffer;
    const rate = this.playbackRate.value;
    // Check the chosen strike, not the loudest of all three in the recording.
    const first = channels === 2 ? Math.floor(offset / 4) * 4 * sampleRate : 0;
    const last = channels === 2 ? first + Math.round(0.15 * sampleRate) : this.buffer.length;
    const peaks = [];
    for (let i = 0; i < channels; i++) {
      let peak = 0;
      for (const x of this.buffer.getChannelData(i).subarray(first, last)) peak = Math.max(peak, Math.abs(x));
      peaks.push(peak);
    }
    const envelope = routes.get(this);
    const output = routes.get(envelope);
    let response;
    if (output instanceof BiquadFilterNode) {
      const frequencies = Float32Array.of(250, 1500, 4400, 11600);
      const magnitudes = new Float32Array(frequencies.length);
      output.getFrequencyResponse(frequencies, magnitudes, new Float32Array(frequencies.length));
      response = Array.from(magnitudes);
    }
    window.scheduled.push({
      when, offset, channels, sampleRate, duration, rate, peaks,
      rise: firstRamp.get(envelope.gain), response,
    });
    return result;
  };
}

function verifyAudio(events, piano = true) {
  const mono = events.filter((e) => e.channels === 1);
  const stereo = events.filter((e) => e.channels === 2);
  assert.ok(mono.length >= 2 && mono.every((e) => e.sampleRate === 16000), 'continuous spectral score');
  assert.ok(events.every((e) => e.peaks.every((x) => x > 0 && x < 1)), 'bounded audible events');
  for (const event of mono) {
    assert.ok(event.rise.level > 0 && event.rise.level <= 0.1, 'quiet spectral accompaniment');
    const attack = event.rise.time - event.when;
    assert.ok(attack > 0 && (event.offset > 0 || attack >= 0.01), 'smooth spectral onset');
    const [low, mid, high, image] = event.response;
    assert.ok(low > 0.95 && mid > 0.6 && mid < 0.8 && high > 0.05 && high < 0.2 && image < 0.03,
      'retain the aperture through 4400 Hz and suppress resampling images');
  }
  assert.ok(stereo.every(e => !e.response && e.rise.level > 0), 'piano keeps its own unfiltered attack');
  assert.equal(stereo.length, piano ? mono.length : 0);
  for (const [i, strike] of stereo.entries()) {
    assert.equal(strike.when, mono[i].when, 'both sources share the same crossing');
    assert.ok(Math.abs(strike.duration - 12) < 0.1);
    assert.ok(Math.abs(12 * Math.log2(strike.rate)) <= 2.001, 'use the nearest sampled key');
    const base = strike.offset - mono[i].offset * strike.rate;
    assert.ok([0, 4, 8].some((t) => Math.abs(t - base) < 0.001), 'resume within the same velocity layer');
  }
}

let browser;
try {
  browser = await chromium.launch({ headless: true });
  for (const { name, ...config } of screens) {
    const startsDark = name === 'mobile';
    const page = await browser.newPage({ ...config, colorScheme: startsDark ? 'dark' : 'light' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error' || /content security policy/i.test(message.text()))
        errors.push(message.text());
    });
    await page.route('https://**/*', (route) =>
      route.fulfill({ contentType: 'application/javascript', body: '' }),
    );

    await page.addInitScript(monitorAudio);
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
    for (const dark of [startsDark, !startsDark]) {
      await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
      await page.waitForFunction((expected) => {
        const host = document.querySelector('zero-locus-app');
        if (host.hasAttribute('data-dark') !== expected) return false;
        const canvas = host.querySelector('canvas');
        const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        // The canvas inherits the paper below it through transparency.
        let active = 0, arcs = 0, dots = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 64) continue;
          const r = data[i], b = data[i + 2];
          if (r - b > 80) active++;
          else if (b - r > 50) arcs++;
          else if (Math.abs(r - b) < 8 && (expected ? r > 220 : r < 50)) dots++;
          if (active >= 5 && arcs >= 100 && dots >= 25) return true;
        }
        return false;
      }, dark);
      assert.equal(await verifyPlayer(page, dark, false), 2);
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
    assert.equal(await verifyPlayer(page, dark, false), 2);
    assert.ok(
      before === (await canvas.evaluate((el) => el.toDataURL())),
      'pointer, wheel and shortcuts must not steer the player',
    );

    await activate();
    await advanced(3);
    await verifyPlayer(page, dark, true);
    assert.ok(before !== (await canvas.evaluate((el) => el.toDataURL())), 'playback must move the drawing');
    verifyAudio(await page.evaluate(() => window.scheduled));
    await page.mouse.move(2, 2);
    await page.screenshot({ path: join(output, name + '-playing.png') });
    await activate();
    const paused = await verifyPlayer(page, dark, false);
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    assert.equal(await verifyPlayer(page, dark, false), paused);
    const prior = await page.evaluate(() => window.scheduled.length);
    await logo.focus();
    await page.keyboard.press('Space');
    await advanced(paused);
    await verifyPlayer(page, dark, true);
    await logo.blur();
    await page.keyboard.press('Space');
    await verifyPlayer(page, dark, false);
    const resumed = await page.evaluate((n) => window.scheduled.slice(n), prior);
    verifyAudio(resumed);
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
    await page.addInitScript(monitorAudio);
    await page.route('https://**/*', (route) => route.fulfill({ contentType: 'application/javascript', body: '' }));
    await page.route('**/piano/*.mp3', (route) => {
      attempts++;
      return route.fulfill({ contentType: 'audio/mpeg', body: 'broken sample' });
    });
    await page.goto(origin);
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('locus-stage').inputState?.cursor > 3);
    await verifyPlayer(page, false, true);
    assert.ok(attempts > 0);
    verifyAudio(await page.evaluate(() => window.scheduled), false);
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
    'Verified the fixed footer, single play/pause logo, autonomous playback, audio and scriptless fallback.',
  );
} finally {
  if (browser) await browser.close();
  await new Promise((resolve) => server.close(resolve));
}

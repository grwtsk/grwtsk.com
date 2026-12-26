import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createStaticServer } from '../server.mjs';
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
  const records = new WeakMap(), curves = new WeakMap();
  let serial = 0;
  for (const method of ['setValueAtTime', 'linearRampToValueAtTime']) {
    const schedule = AudioParam.prototype[method];
    AudioParam.prototype[method] = function (value, time) {
      if (!curves.has(this)) curves.set(this, []);
      curves.get(this).push({ value, time, ramp: method === 'linearRampToValueAtTime' });
      return schedule.call(this, value, time);
    };
  }
  window.scheduled = [];
  AudioBufferSourceNode.prototype.start = function (when, offset = 0, ...rest) {
    const result = start.call(this, when, offset, ...rest);
    const { numberOfChannels: channels, sampleRate, duration } = this.buffer;
    if (!records.has(this.buffer)) records.set(this.buffer, ++serial);
    // Check the chosen strike, not the loudest of all three in the recording.
    const first = Math.floor(offset / 4) * 4 * sampleRate;
    const last = first + Math.round(0.15 * sampleRate);
    const peaks = [];
    for (let i = 0; i < channels; i++) {
      let peak = 0;
      for (const x of this.buffer.getChannelData(i).subarray(first, last)) peak = Math.max(peak, Math.abs(x));
      peaks.push(peak);
    }
    window.scheduled.push({
      when, offset, channels, duration, peaks,
      recording: records.get(this.buffer), curve: curves.get(this.playbackRate) ?? [],
    });
    return result;
  };
}

function verifyAudio(events, piano = true, previous = null) {
  assert.ok(events.length >= 2, 'scheduled successive crossings');
  assert.ok(events.every(e => e.channels === (piano ? 2 : 1)), 'one instrument without the raw spectrum');
  assert.ok(events.every(e => e.peaks.every(x => x > 0 && x < 1)), 'bounded audible strikes');
  const tick = durationForGap(1);
  let bent = false, shifted = false;
  for (const [i, event] of events.entries()) {
    assert.ok(Math.abs(event.duration - (piano ? 12 : 4)) < 0.1, 'instrument recording length');
    assert.ok(event.offset >= 0 && event.offset < event.duration);
    if (!previous || i) assert.equal(event.offset % 4, 0, 'start at a dynamic boundary');
    const { curve } = event;
    assert.ok(curve.length && !curve[0].ramp, 'initial pitch');
    for (const [k, point] of curve.entries()) {
      assert.ok(Number.isFinite(point.value) && point.value > 0);
      if (piano) assert.ok(Math.abs(12 * Math.log2(point.value)) <= 2.501, 'bounded pitch bend');
      if (k && point.ramp) {
        assert.ok(point.time >= curve[k - 1].time);
        if (Math.abs(point.value - curve[0].value) > 1e-5) bent = true;
      }
    }
    if (i) {
      const spacing = event.when - events[i - 1].when;
      assert.ok(spacing > 0, 'a single strike per crossing');
      // Skip the partial gap after resuming when comparing with the unbent clock.
      if ((!previous || i > 1) && Math.abs(spacing - Math.round(spacing / tick) * tick) > 1e-4)
        shifted = true;
    }
  }
  assert.ok(bent, 'the aperture moves the pitch during a strike');
  if (!previous) assert.ok(shifted, 'crossings move off the uniform tick grid');
  else {
    const first = events[0];
    assert.ok(previous.some(e => e.recording === first.recording &&
      Math.floor(e.offset / 4) === Math.floor(first.offset / 4)), 'resume the same recording and dynamic');
    assert.ok(first.offset % 4 > 0, 'resume inside the strike instead of replaying its attack');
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
        let violet = 0, blue = 0, turquoise = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 64) continue;
          const r = data[i], g = data[i + 1], b = data[i + 2];
          if (r - b > 80) active++;
          else if (b - r > 50) arcs++;
          else if (Math.abs(r - b) < 8 && (expected ? r > 220 : r < 50)) dots++;
          if (r > g + 5 && b > r + 10) violet++;
          if (g > r + 10 && b > g + 10) blue++;
          if (g > b + 4 && b > r + 10) turquoise++;
          if (active >= 5 && arcs >= 100 && dots >= 25 && violet >= 5 && blue >= 5 && turquoise >= 5)
            return true;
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
    await page.waitForFunction(() => window.scheduled.length >= 5);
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
    const prior = await page.evaluate(() => window.scheduled);
    await logo.focus();
    await page.keyboard.press('Space');
    await advanced(paused);
    await verifyPlayer(page, dark, true);
    await logo.blur();
    await page.keyboard.press('Space');
    await verifyPlayer(page, dark, false);
    const resumed = await page.evaluate((n) => window.scheduled.slice(n), prior.length);
    verifyAudio(resumed, true, prior);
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
    await page.waitForFunction(() => window.scheduled.length >= 5);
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
    'Verified the fixed footer, one control, contribution colors, pitch and tempo bends, resume and fallbacks.',
  );
} finally {
  if (browser) await browser.close();
  await new Promise((resolve) => server.close(resolve));
}

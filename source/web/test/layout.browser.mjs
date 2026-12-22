import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createStaticServer } from '../server.mjs';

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
    return [style.backgroundImage, style.backgroundPositionX, style.transform];
  });
  assert.match(sprite[0], /\.webp/);
  // The pre-centered full disk uses the opposite frame during playback.
  assert.equal(sprite[1], dark !== playing ? '0%' : '100%');
  assert.equal(sprite[2], playing ? 'none' : 'matrix(1, 0, 0, 1, -5, 0)');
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
    const { cursor, userCount, userValues, activeBands, zeroCount, wordBits, packedBits, packed } =
      stage.inputState;
    return {
      cursor,
      userCount,
      userValues,
      userMask: activeBands >>> 21,
      zeroCount,
      wordBits,
      packedBits,
      bytes: packed.length,
    };
  });
  assert.equal(state.userCount, 0);
  assert.deepEqual(state.userValues, []);
  assert.equal(state.userMask, 0);
  assert.ok(state.zeroCount > 0);
  assert.equal(state.wordBits, Math.ceil(Math.log2(state.zeroCount + 1)));
  assert.equal(state.bytes, Math.ceil(state.packedBits / 8));
  return state.cursor;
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

    // AudioWorklet requests are not always surfaced as Playwright page responses.
    const modules = new Map();
    const spectrum = [];
    function observe(req, res) {
      const path = new URL(req.url, origin).pathname;
      if (path.startsWith('/spectrum/')) spectrum.push(path);
      if (path === '/affine.wasm') res.once('finish', () => modules.set('wasm', res.statusCode));
      const id = path.match(/\/(spectral\.worker|four-returns\.worklet)(?:-[\w-]+)?\.js$/)?.[1];
      if (id) res.once('finish', () => modules.set(id, res.statusCode));
    }
    server.on('request', observe);
    await page.goto(origin);
    const app = page.locator('main > zero-locus-app[data-ready]');
    const logo = app.locator('button[data-action=play]');
    const activate = () => (config.hasTouch ? logo.tap() : logo.click());
    const advanced = (from) =>
      page.waitForFunction((x) => document.querySelector('locus-stage').inputState.cursor > x, from);
    await app.getByRole('button', { name: 'Play', exact: true }).waitFor();
    await page.waitForFunction(() => {
      const stage = document.querySelector('locus-stage');
      return stage.getAttribute('aria-busy') !== 'true' && stage.inputState?.zeroCount > 0;
    });
    for (const dark of [startsDark, !startsDark]) {
      await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
      await page.waitForFunction((expected) => {
        const host = document.querySelector('zero-locus-app');
        if (host.hasAttribute('data-dark') !== expected) return false;
        const canvas = host.querySelector('canvas');
        const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        if (data[0] !== (expected ? 30 : 255)) return false;
        for (let i = 0; i < data.length; i += 4 * 101) {
          if (Math.abs(data[i] - data[0]) > 64) return true;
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
    await page.mouse.move(2, 2);
    await page.screenshot({ path: join(output, name + '-playing.png') });
    await activate();
    const paused = await verifyPlayer(page, dark, false);
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    assert.equal(await verifyPlayer(page, dark, false), paused);
    await logo.focus();
    await page.keyboard.press('Space');
    await advanced(paused);
    await verifyPlayer(page, dark, true);
    await logo.blur();
    await page.keyboard.press('Space');
    await verifyPlayer(page, dark, false);

    assert.deepEqual(errors, [], name + ' browser errors: ' + errors.join('\n'));
    for (const id of ['wasm', 'spectral.worker', 'four-returns.worklet'])
      assert.equal(modules.get(id), 200, id);
    assert.deepEqual(
      spectrum.sort(),
      Array.from({ length: 6 }, (_, i) => '/spectrum/freq-0' + i + '.bin'),
    );
    server.off('request', observe);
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

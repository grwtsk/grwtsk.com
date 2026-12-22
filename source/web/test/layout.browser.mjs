import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createStaticServer } from '../server.mjs';

// This is a browser-only verification tool, isolated from the production
// npm dependency graph. The workflow provisions the exact test tool version.
const modulePath = process.env.PLAYWRIGHT_MODULE;
assert.ok(modulePath, 'Set PLAYWRIGHT_MODULE to the installed playwright-core/index.mjs');
const { chromium } = await import(pathToFileURL(resolve(modulePath)).href);
const output = resolve(process.env.LAYOUT_ARTIFACT_DIR ?? '.layout-check');
mkdirSync(output, { recursive: true });
const sampleTraffic = { date: '2026-12-01', count: 21 };
const server = createStaticServer(undefined, async () => sampleTraffic).listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
let browser;
const close = () => new Promise(resolve => server.close(resolve));
try {
  browser = await chromium.launch({ headless: true });
  for (const config of [
    { name: 'desktop', viewport: { width: 1440, height: 900 } },
    { name: 'mobile', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    { name: 'landscape', viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true }
  ]) {
    const startsDark = config.name === 'mobile';
    const page = await browser.newPage({ ...config, colorScheme: startsDark ? 'dark' : 'light' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error' || /content security policy/i.test(message.text())) {
        errors.push(message.text());
      }
    });
    // Keep analytics offline without masking failures on any same-origin asset.
    await page.route('https://**/*', route => route.fulfill({ contentType: 'application/javascript', body: '' }));

    // AudioWorklet requests are not always surfaced as Playwright page responses.
    const modules = new Map();
    const spectrumRequests = new Set();
    function observeModule(req, res) {
      const path = new URL(req.url, origin).pathname;
      if (path.startsWith('/spectrum/')) spectrumRequests.add(path);
      if (req.url === '/affine.wasm') res.once('finish', () => modules.set('wasm', res.statusCode));
      const name = req.url.match(/\/(spectral\.worker|four-returns\.worklet)(?:-[\w-]+)?\.js$/)?.[1];
      if (name) res.once('finish', () => modules.set(name, res.statusCode));
    }
    server.on('request', observeModule);
    await page.goto(origin);
    const app = page.locator('main > zero-locus-app[data-ready]');
    const canvas = app.locator('locus-stage canvas');
    const position = app.locator('score-transport input[type=range]');
    const button = name => app.getByRole('button', { name, exact: true });
    // A native range input can move before the frame and its worker result.
    // Wait for the same anchor to be drawn with the settled measurement.
    const waitForPosition = integer => page.waitForFunction(expected => {
      const transport = document.querySelector('score-transport');
      return transport.anchor === expected &&
        transport.querySelector('input[type=range]').valueAsNumber === expected &&
        document.querySelector('locus-stage').getAttribute('aria-busy') === 'false';
    }, integer);
    await canvas.waitFor({ state: 'visible' });
    await waitForPosition(2);
    await page.waitForFunction(() => {
      const surface = document.querySelector('locus-stage canvas');
      const { width, height } = surface;
      const { data } = surface.getContext('2d').getImageData(0, 0, width, height);
      // Sample across the frame to catch a blank canvas even if the host is ready.
      for (let i = 0; i < data.length; i += 4 * 101) {
        if (Math.abs(data[i] - data[0]) > 64) return true;
      }
      return false;
    });
    const verifyLayout = async dark => {
      const layout = await page.evaluate(() => {
        const { scrollWidth, scrollHeight } = document.documentElement;
        const canvas = document.querySelector('locus-stage canvas');
        const stage = canvas.getBoundingClientRect();
        const reset = document.querySelector('[data-action="reset"]').getBoundingClientRect();
        const invert = document.querySelector('[data-action="invert"]').getBoundingClientRect();
        return {
          text: document.querySelector('main').innerText.trim(),
          background: Array.from(canvas.getContext('2d').getImageData(0, 0, 1, 1).data),
          surfaces: ['html', 'body', 'main', 'zero-locus-app'].map(selector =>
            getComputedStyle(document.querySelector(selector)).backgroundColor),
          width: innerWidth, height: innerHeight, scrollWidth, scrollHeight,
          resetEdge: reset.right, invertEdge: invert.left,
          stage: { width: stage.width, height: stage.height }
        };
      });
      assert.equal(layout.text, '');
      assert.ok(layout.resetEdge < layout.width * .22 && layout.invertEdge > layout.width * .68,
        'Top controls must leave the center of the chamber clear');
      assert.deepEqual(layout.background, dark ? [30, 30, 30, 255] : [255, 255, 255, 255]);
      assert.deepEqual(layout.surfaces, Array(4).fill(dark ? 'rgb(30, 30, 30)' : 'rgb(255, 255, 255)'));
      assert.ok(layout.stage.width > layout.width / 2 && layout.stage.height > layout.height / 2);
      assert.ok(layout.scrollWidth <= layout.width + 1);
      assert.ok(layout.scrollHeight <= layout.height + 1);
      for (const name of ['Play', 'Next closed point', 'Previous closed point', 'Invert ink and paper', 'Mute', 'Layers']) {
        assert.ok(await button(name).isVisible(), config.name + ' missing ' + name);
      }
    };
    await verifyLayout(startsDark);
    if (startsDark) {
      await page.emulateMedia({ colorScheme: 'light' });
      await page.locator('zero-locus-app[data-dark]').waitFor({ state: 'detached' });
      await verifyLayout(false);
    }
    assert.equal(modules.get('wasm'), 200, 'browser received the Rust module');
    const inputState = () => app.locator('locus-stage').evaluate(stage => {
      const { wordBits, zeroCount, userCount, activeBands, packedBits, packed } = stage.inputState;
      return { wordBits, zeroCount, userCount, packedBits, userMask: activeBands >>> 21, bytes: packed.length };
    });
    const first = await inputState();
    assert.equal(first.userMask, 0);
    assert.equal(first.userCount, 4);
    assert.equal(first.wordBits, Math.ceil(Math.log2(first.zeroCount + first.userCount + 1)));
    assert.equal(first.bytes, Math.ceil(first.packedBits / 8));
    assert.equal(await position.getAttribute('min'), '2');
    assert.equal(await position.getAttribute('max'), '827969');
    assert.equal(await position.inputValue(), '2');
    await page.screenshot({ path: join(output, config.name + '-home.png') });
    if (config.name === 'desktop') {
      const recovered = await app.locator('locus-stage').evaluate(stage => {
        stage.reserveInputs(6);
        stage.setInput(4, 0.125);
        const original = structuredClone(stage.inputState);
        stage.setInput(4, 0.875);
        const updated = stage.inputState;
        stage.reserveInputs(4);
        stage.restoreInputState(original);
        const restored = stage.inputState;
        const broken = structuredClone(updated);
        broken.shape.high = 500;
        let rejected = false;
        try { stage.restoreInputState(broken); } catch { rejected = true; }
        const intact = stage.inputState.userValues[4];
        stage.reserveInputs(4);
        return [original.userValues[4], updated.userValues[4], restored.userValues[4], rejected, intact];
      });
      assert.deepEqual(recovered, [0.125, 0.875, 0.125, true, 0.125]);
    }
    await button('Invert ink and paper').click();
    await page.locator('zero-locus-app[data-dark]').waitFor();
    await verifyLayout(true);
    await page.screenshot({ path: join(output, config.name + '-dark.png') });
    if (config.name === 'desktop') {
      const downloading = page.waitForEvent('download');
      await button('Download current geometry as SVG').click();
      const svg = readFileSync(await (await downloading).path(), 'utf8');
      assert.match(svg, /<rect width="100%" height="100%" fill="#1e1e1e"/i);
    }
    await button('Invert ink and paper').click();
    await page.locator('zero-locus-app[data-dark]').waitFor({ state: 'detached' });

    await button('Next closed point').click();
    await waitForPosition(3);
    await button('Previous closed point').click();
    await waitForPosition(2);
    await position.press('End');
    await waitForPosition(827969);
    const last = await inputState();
    assert.equal(last.userMask, 8, 'the seek band is reserved');
    assert.equal(last.wordBits, Math.ceil(Math.log2(last.zeroCount + last.userCount + 1)));
    assert.ok(last.wordBits > first.wordBits, 'resolution expands with the aperture');
    await position.press('Home');
    await waitForPosition(2);
    assert.equal((await inputState()).wordBits, first.wordBits);
    if (config.name === 'desktop') {
      // Drag an empty margin to rotate the chamber, away from the track.
      const bounds = await canvas.boundingBox();
      await page.mouse.move(bounds.x + 90, bounds.y + bounds.height / 2);
      await page.mouse.down();
      await page.mouse.move(bounds.x + 120, bounds.y + bounds.height / 2 + 10);
      assert.equal((await inputState()).userMask, 15, 'all four controls are concurrent');
      const resized = await app.locator('locus-stage').evaluate(stage => {
        const before = stage.inputState;
        stage.reserveInputs(65);
        stage.setInput(64, 0.875);
        const expanded = stage.inputState;
        stage.reserveInputs(4);
        const after = stage.inputState;
        return {
          intact: before.userValues.every((v, i) => v === expanded.userValues[i] && v === after.userValues[i]),
          distant: expanded.userValues[64],
          active: (expanded.activity[2] >>> 21) & 1,
          widths: [before.wordBits, expanded.wordBits, after.wordBits],
        };
      });
      const expandedBits = Math.ceil(Math.log2(first.zeroCount + 65 + 1));
      assert.deepEqual(resized, {
        intact: true, distant: 0.875, active: 1, widths: [first.wordBits, expandedBits, first.wordBits],
      });
      await page.mouse.up();
      await page.waitForFunction(() => (document.querySelector('locus-stage').inputState.activeBands >>> 21) === 8);
    }
    await button('Play').click();
    await button('Pause').waitFor();
    await page.waitForFunction(() => document.querySelector('score-transport input[type=range]').valueAsNumber > 2);
    await button('Pause').click();
    await button('Play').waitFor();
    assert.deepEqual(errors, [], config.name + ' browser errors: ' + errors.join('\n'));
    assert.equal(modules.get('spectral.worker'), 200, 'spectral worker loaded');
    assert.equal(modules.get('four-returns.worklet'), 200, 'audio worklet loaded');
    assert.deepEqual([...spectrumRequests].sort(),
      Array.from({ length: 6 }, (_, i) => '/spectrum/freq-0' + i + '.bin'),
      'navigation and playback may only request ordinates from the spectrum directory');
    server.off('request', observeModule);
    await page.close();
  }
  const scriptless = await browser.newPage({ javaScriptEnabled: false, colorScheme: 'dark' });
  await scriptless.route('https://**/*', route => route.abort());
  await scriptless.goto(origin);
  assert.equal(await scriptless.locator('main').count(), 1);
  assert.equal(await scriptless.locator('main > *').count(), 1);
  assert.equal(await scriptless.locator('main > zero-locus-app:empty').count(), 1);
  assert.equal((await scriptless.locator('main').textContent()).trim(), '');
  const logo = await scriptless.locator('footer .footer-logo').boundingBox();
  const viewport = scriptless.viewportSize();
  assert.ok(logo && Math.abs(2 * logo.x + logo.width - viewport.width) <= 1);
  assert.ok(logo && Math.abs(2 * logo.y + logo.height - viewport.height) <= 1);
  for (const selector of ['body', 'main', 'footer']) {
    assert.equal(await scriptless.locator(selector).evaluate(el => getComputedStyle(el).backgroundColor),
      'rgb(30, 30, 30)');
  }
  await scriptless.close();
  console.log('Verified responsive chamber, navigation, playback, audio modules and scriptless fallback.');
} finally {
  if (browser) await browser.close();
  await close();
}

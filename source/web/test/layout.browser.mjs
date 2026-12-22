import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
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
    const page = await browser.newPage(config);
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
    function observeModule(req, res) {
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
    await canvas.waitFor({ state: 'visible' });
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
          width: innerWidth, height: innerHeight, scrollWidth, scrollHeight,
          resetEdge: reset.right, invertEdge: invert.left,
          stage: { width: stage.width, height: stage.height }
        };
      });
      assert.equal(layout.text, '');
      assert.ok(layout.resetEdge < layout.width * .22 && layout.invertEdge > layout.width * .68,
        'Top controls must leave the center of the chamber clear');
      assert.deepEqual(layout.background, dark ? [30, 30, 30, 255] : [255, 255, 255, 255]);
      assert.ok(layout.stage.width > layout.width / 2 && layout.stage.height > layout.height / 2);
      assert.ok(layout.scrollWidth <= layout.width + 1);
      assert.ok(layout.scrollHeight <= layout.height + 1);
      for (const name of ['Play', 'Next closed point', 'Previous closed point', 'Invert ink and paper', 'Mute', 'Layers']) {
        assert.ok(await button(name).isVisible(), config.name + ' missing ' + name);
      }
    };
    await verifyLayout(false);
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
    assert.equal(await position.getAttribute('min'), '0');
    assert.equal(await position.getAttribute('max'), '66021');
    assert.equal(await position.inputValue(), '0');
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
    await button('Invert ink and paper').click();
    await page.locator('zero-locus-app[data-dark]').waitFor({ state: 'detached' });

    const waitForPosition = index => page.waitForFunction(
      expected => document.querySelector('score-transport input[type=range]').valueAsNumber === expected, index
    );
    await button('Next closed point').click();
    await waitForPosition(1);
    await button('Previous closed point').click();
    await waitForPosition(0);
    await position.press('End');
    await waitForPosition(66021);
    const last = await inputState();
    assert.equal(last.userMask, 8, 'the seek band is reserved');
    assert.equal(last.wordBits, Math.ceil(Math.log2(last.zeroCount + last.userCount + 1)));
    assert.ok(last.wordBits > first.wordBits, 'resolution expands with the aperture');
    await position.press('Home');
    await waitForPosition(0);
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
      assert.deepEqual(resized, { intact: true, distant: 0.875, active: 1, widths: [5, 7, 5] });
      await page.mouse.up();
      await page.waitForFunction(() => (document.querySelector('locus-stage').inputState.activeBands >>> 21) === 8);
    }
    await button('Play').click();
    await button('Pause').waitFor();
    await page.waitForFunction(() => document.querySelector('score-transport input[type=range]').valueAsNumber > 0);
    await button('Pause').click();
    await button('Play').waitFor();
    assert.deepEqual(errors, [], config.name + ' browser errors: ' + errors.join('\n'));
    assert.equal(modules.get('spectral.worker'), 200, 'spectral worker loaded');
    assert.equal(modules.get('four-returns.worklet'), 200, 'audio worklet loaded');
    server.off('request', observeModule);
    await page.close();
  }
  const scriptless = await browser.newPage({ javaScriptEnabled: false });
  await scriptless.route('https://**/*', route => route.abort());
  await scriptless.goto(origin);
  assert.equal(await scriptless.locator('main').count(), 1);
  assert.equal(await scriptless.locator('main > *').count(), 1);
  assert.equal(await scriptless.locator('main > zero-locus-app:empty').count(), 1);
  assert.equal((await scriptless.locator('main').textContent()).trim(), '');
  assert.ok(await scriptless.locator('footer .footer-logo').isVisible());
  await scriptless.close();
  console.log('Verified responsive chamber, navigation, playback, audio modules and scriptless fallback.');
} finally {
  if (browser) await browser.close();
  await close();
}

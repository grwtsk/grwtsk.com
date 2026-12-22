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

// No physical device, browser permission prompt or loopback to the speakers.
function fakeMicrophone(mode) {
  const mic = window.testMic = { requests: [], tracks: [] };
  // Tap the speaker mix in parallel. The synthetic mic feeds a MediaStream,
  // so its own oscillator cannot satisfy the output check.
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (target, ...args) {
    if (target === this.context.destination) {
      const meter = this.context.createAnalyser();
      meter.fftSize = 4096;
      const samples = new Float32Array(meter.fftSize);
      connect.call(this, meter);
      mic.outputPeak = () => {
        if (meter.context.state !== 'running') return 0;
        meter.getFloatTimeDomainData(samples);
        let peak = 0;
        for (const value of samples) peak = Math.max(peak, Math.abs(value));
        return peak;
      };
    }
    return connect.call(this, target, ...args);
  };
  navigator.mediaDevices.getUserMedia = async constraints => {
    mic.requests.push(Boolean(constraints.audio) && !constraints.video);
    mic.constraints = constraints.audio;
    if (mode === 'deny') throw new DOMException('Permission denied', 'NotAllowedError');
    const audio = mic.audio ??= new AudioContext();
    const tone = audio.createOscillator();
    const gain = audio.createGain();
    const destination = audio.createMediaStreamDestination();
    tone.frequency.value = 150;
    gain.gain.value = 0;
    tone.connect(gain).connect(destination);
    mic.tone = tone;
    mic.gain = gain;
    tone.start();
    const [track] = destination.stream.getAudioTracks();
    // Web Audio's synthetic track has no microphone processing settings.
    track.getSettings = () => ({ echoCancellation: false });
    mic.tracks.push(track);
    if (mode === 'delay') await new Promise(resolve => { mic.grant = resolve; });
    return destination.stream;
  };
}

async function checkSilence(page, expectedCursor) {
  // Allow the release to finish, then check more than a single silent frame.
  await page.waitForFunction(() =>
    document.querySelector('locus-stage').engine.ambient === null && window.testMic.outputPeak() < 1e-6,
    undefined, { timeout: 4000 });
  const { start, finish, peak } = await page.evaluate(async () => {
    const stage = document.querySelector('locus-stage');
    const start = stage.inputState.cursor;
    const until = performance.now() + 400;
    let peak = 0;
    do {
      await new Promise(requestAnimationFrame);
      peak = Math.max(peak, window.testMic.outputPeak());
    } while (performance.now() < until);
    return { start, finish: stage.inputState.cursor, peak };
  });
  if (expectedCursor !== undefined) assert.equal(start, expectedCursor, 'waiting did not advance the score');
  assert.equal(finish, start, 'the cursor holds without a prediction');
  assert.ok(peak < 1e-6, 'no speaker output without a prediction');
  return start;
}

async function checkAmbientResponse(page) {
  const capture = await page.evaluate(() => window.testMic.constraints);
  assert.equal(capture.noiseSuppression, false);
  assert.equal(capture.autoGainControl, false);
  assert.deepEqual(capture.echoCancellation, { exact: false });

  async function startTone(cursor) {
    await page.evaluate(() => { window.testMic.gain.gain.value = 0.001; });
    await page.waitForFunction(from =>
      document.querySelector('locus-stage').inputState.cursor > from && window.testMic.outputPeak() > 1e-5,
      cursor, { timeout: 5000 });
  }

  // Same stream and level throughout. Only the frequency changes.
  async function waitForBand(index) {
    const state = await page.waitForFunction(i => {
      const room = document.querySelector('locus-stage').engine.ambient;
      if (!room || room.level <= 0) return false;
      const dominant = room.bands[i] > Math.max(...room.bands.filter((_, j) => i !== j));
      return dominant && { brightness: room.brightness, level: room.level };
    }, index, { timeout: 4000 });
    return state.jsonValue();
  }
  await startTone(2);
  await page.waitForFunction(() => document.querySelector('locus-stage').inputState.cursor >= 3);
  const hum = await waitForBand(0);
  await page.evaluate(() => { window.testMic.tone.frequency.value = 3500; });
  const high = await waitForBand(3);
  assert.ok(high.brightness > hum.brightness, 'high frequencies brighten the chamber');
  assert.equal(await page.locator('canvas:visible').count(), 1);
  assert.equal(await page.locator('.footer-logo:visible').count(), 1);

  await page.evaluate(() => { window.testMic.gain.gain.value = 0; });
  const held = await checkSilence(page);
  assert.ok(await page.getByRole('button', { name: 'Pause', exact: true }).isVisible(),
    'listening remains active while the score waits');
  await startTone(held);
  await waitForBand(3);
  assert.deepEqual(await page.evaluate(() => window.testMic.tracks.map(t => t.readyState)), ['live']);
}

try {
  browser = await chromium.launch({ headless: true });
  for (const { name, mic, ...options } of [
    { name: 'desktop', mic: 'allow', viewport: { width: 1440, height: 900 } },
    { name: 'mobile', mic: 'deny', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    { name: 'landscape', mic: 'delay', viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true }
  ]) {
    const page = await browser.newPage(options);
    await page.addInitScript(fakeMicrophone, mic);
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
    const toggle = app.locator('button[data-action="play"]');
    const logo = toggle.locator('.footer-logo');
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
        return {
          text: document.querySelector('main').innerText.trim(),
          background: Array.from(canvas.getContext('2d').getImageData(0, 0, 1, 1).data),
          width: innerWidth, height: innerHeight, scrollWidth, scrollHeight,
          stage: { width: stage.width, height: stage.height }
        };
      });
      assert.equal(layout.text, '');
      assert.equal(await page.locator('canvas:visible').count(), 1, 'one composite drawing');
      assert.equal(await page.getByRole('button').count(), 1, 'only the logo controls playback');
      assert.equal(await page.locator('input:visible, select:visible, textarea:visible').count(), 0);
      assert.equal(await page.locator('.footer-logo:visible').count(), 1, 'no duplicate footer mark');
      const mark = await logo.boundingBox();
      assert.ok(mark && Math.abs(mark.x + mark.width / 2 - layout.width / 2) <= 1, 'centered logo');
      assert.ok(mark.y > layout.height / 2 && mark.y + mark.height <= layout.height, 'logo in view');
      assert.notEqual(await logo.evaluate(element => getComputedStyle(element).backgroundImage), 'none');
      const target = await button('Play').boundingBox();
      assert.ok(target && target.width >= 44 && target.height >= 44, 'touch-sized play button');
      assert.deepEqual(layout.background, dark ? [30, 30, 30, 255] : [255, 255, 255, 255]);
      assert.ok(layout.stage.width > layout.width / 2 && layout.stage.height > layout.height / 2);
      assert.ok(layout.scrollWidth <= layout.width + 1);
      assert.ok(layout.scrollHeight <= layout.height + 1);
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
    const waitForCursor = x => page.waitForFunction(
      expected => document.querySelector('locus-stage').inputState.cursor === expected, x
    );
    await waitForCursor(2);
    await page.screenshot({ path: join(output, name + '-home.png') });
    if (name === 'desktop') {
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
    await page.keyboard.press('d');
    await page.locator('zero-locus-app[data-dark]').waitFor();
    await verifyLayout(true);
    await page.screenshot({ path: join(output, name + '-dark.png') });
    await page.keyboard.press('d');
    await page.locator('zero-locus-app[data-dark]').waitFor({ state: 'detached' });

    await page.keyboard.press('ArrowRight');
    await waitForCursor(3);
    await page.keyboard.press('ArrowLeft');
    await waitForCursor(2);
    await page.keyboard.press('End');
    await waitForCursor(827_969);
    const last = await inputState();
    assert.equal(last.wordBits, Math.ceil(Math.log2(last.zeroCount + last.userCount + 1)));
    assert.ok(last.wordBits > first.wordBits, 'resolution expands with the aperture');
    await page.keyboard.press('Home');
    await waitForCursor(2);
    assert.equal((await inputState()).wordBits, first.wordBits);
    if (name === 'desktop') {
      // Exercise the seek input through the engine now that there is no slider.
      await app.locator('locus-stage').evaluate(stage => stage.engine.seek(2));
      assert.equal((await inputState()).userMask, 8, 'the seek band is reserved');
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
    const activateLogo = () => options.hasTouch ? toggle.tap() : toggle.click();
    const spriteFrame = () => logo.evaluate(element => getComputedStyle(element).backgroundPositionX);
    const idleFrame = await spriteFrame();
    const requests = () => page.evaluate(() => window.testMic.requests);
    const tracks = () => page.evaluate(() => window.testMic.tracks.map(track => track.readyState));
    assert.deepEqual(await requests(), [], 'no capture on load or canvas interaction');
    await activateLogo();
    await button('Pause').waitFor();
    assert.notEqual(await spriteFrame(), idleFrame, 'the mark changes with playback');
    await checkSilence(page, 2);
    assert.deepEqual(await requests(), [true], 'request only audio once on play');
    assert.deepEqual(await tracks(), mic === 'deny' ? [] : ['live']);
    assert.equal(await page.getByRole('button').count(), 1, 'no additional microphone control');
    if (mic === 'allow') await checkAmbientResponse(page);
    await activateLogo();
    await button('Play').waitFor();
    assert.equal(await spriteFrame(), idleFrame);
    if (mic === 'delay') {
      // A permission decision arriving after Pause must not restart capture.
      await page.evaluate(() => window.testMic.grant());
      await page.waitForFunction(() => window.testMic.tracks[0].readyState === 'ended');
    }
    assert.deepEqual(await tracks(), mic === 'deny' ? [] : ['ended']);
    await checkSilence(page);
    if (name === 'desktop') {
      // A focused button should handle Space exactly once, even with the global shortcut.
      await button('Play').press('Space');
      await button('Pause').waitFor();
      assert.deepEqual(await requests(), [true, true]);
      assert.deepEqual(await tracks(), ['ended', 'live'], 'resume captures a new track');
      await page.keyboard.press('m');
      assert.deepEqual(await tracks(), ['ended', 'ended'], 'mute stops listening');
      await page.keyboard.press('m');
      await page.waitForFunction(() => window.testMic.tracks[2]?.readyState === 'live');
      await page.keyboard.press('Enter');
      await button('Play').waitFor();
      assert.deepEqual(await tracks(), ['ended', 'ended', 'ended']);
    }
    await page.evaluate(() => window.testMic.audio?.close());
    assert.deepEqual(errors, [], name + ' browser errors: ' + errors.join('\n'));
    if (mic === 'allow') {
      assert.equal(modules.get('spectral.worker'), 200, 'spectral worker loaded');
      assert.equal(modules.get('four-returns.worklet'), 200, 'audio worklet loaded');
    }
    server.off('request', observeModule);
    await page.close();
  }
  // The same mark is the only retry affordance if the initial load fails.
  const retry = await browser.newPage();
  await retry.addInitScript(fakeMicrophone, 'deny');
  await retry.route('https://**/*', route => route.abort());
  await retry.route('**/affine.wasm', route => route.fulfill({ status: 503 }), { times: 1 });
  await retry.goto(origin);
  await retry.getByRole('button', { name: 'Retry loading' }).click();
  await retry.getByRole('button', { name: 'Play', exact: true }).waitFor();
  assert.equal(await retry.locator('canvas:visible').count(), 1);
  assert.equal(await retry.getByRole('button').count(), 1);
  await retry.close();

  const scriptless = await browser.newPage({ javaScriptEnabled: false });
  await scriptless.route('https://**/*', route => route.abort());
  await scriptless.goto(origin);
  assert.equal(await scriptless.locator('main').count(), 1);
  assert.equal(await scriptless.locator('main > *').count(), 1);
  assert.equal(await scriptless.locator('main > zero-locus-app:empty').count(), 1);
  assert.equal((await scriptless.locator('main').textContent()).trim(), '');
  assert.ok(await scriptless.locator('footer .footer-logo').isVisible());
  await scriptless.close();
  console.log('Verified responsive chamber, navigation, playback, ambient response, microphone lifetime, audio modules and scriptless fallback.');
} finally {
  if (browser) await browser.close();
  await close();
}

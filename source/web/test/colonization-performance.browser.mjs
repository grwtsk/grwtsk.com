// Time the production point pass with the browser's real animation clock.
// Run separately from the deterministic screenshot and steering tests.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createStaticServer } from '../server.mjs';

const modulePath = process.env.PLAYWRIGHT_MODULE;
assert.ok(modulePath, 'Set PLAYWRIGHT_MODULE to the installed playwright-core/index.mjs');
const { chromium } = await import(pathToFileURL(resolve(modulePath)).href);
const browser = await chromium.launch({
  headless: true,
  args: ['--enable-gpu', '--disable-accelerated-2d-canvas',
    ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])],
});
const server = createStaticServer();
server.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  for (const [width, height] of [[1187, 850], [390, 863]]) {
    const page = await browser.newPage({
      viewport: { width, height }, deviceScaleFactor: 2, reducedMotion: 'no-preference',
    });
    const errors = [];
    let workers = 0;
    page.on('worker', () => workers++);
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      const gl = WebGL2RenderingContext.prototype, draw = gl.drawArrays;
      const times = [];
      gl.drawArrays = function (mode, first, count) {
        const result = draw.call(this, mode, first, count);
        if (mode === this.POINTS && count === 1890) times.push(performance.now());
        return result;
      };
      window.fullFrames = times;
    });
    await page.goto('http://127.0.0.1:' + server.address().port + '/spec-z-the-prime-spectrum-of-the-ring-of-integers/');
    await page.waitForFunction(() => window.fullFrames.length >= 60, null, { timeout: 120000 });
    const result = await page.evaluate(async () => {
      const start = performance.now();
      await new Promise(resolve => setTimeout(resolve, 15000));
      const end = performance.now();
      const frames = window.fullFrames.filter(t => t >= start && t < end);
      const gaps = frames.slice(1).map((t, i) => t - frames[i]).sort((a, b) => a - b);
      return {
        frames: frames.length, seconds: (end - start) / 1000,
        fps: frames.length * 1000 / (end - start),
        medianMs: gaps[Math.floor(gaps.length / 2)], p95Ms: gaps[Math.floor(gaps.length * 0.95)],
      };
    });
    assert.deepEqual(errors, []);
    assert.ok(result.frames > 1, 'Expected an animated, fully grown WebGL scene');
    console.log(JSON.stringify({ width, height, deviceScaleFactor: 2, workers, ...result }));
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}

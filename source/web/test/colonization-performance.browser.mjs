// Time the production point pass with the browser's real animation clock.
// Run separately from the deterministic screenshot and steering tests.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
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
// --stress adds competing CPU work without replacing rAF or slowing
// down the browser clock. Only these four threads are started and stopped.
const load = [];
try {
  if (process.argv.includes('--stress')) {
    for (let i = 0; i < 4; i++) {
      load.push(new Worker(`
        const { parentPort } = require('node:worker_threads');
        let sum = 0;
        for (;;) {
          for (let i = 0; i < 10000000; i++) sum = Math.sqrt(i + sum);
          parentPort.postMessage(sum);
        }
      `, { eval: true }));
    }
    await Promise.all(load.map(worker => once(worker, 'message')));
  }
  for (const [width, height] of [[1187, 850], [390, 863]]) {
    const page = await browser.newPage({
      viewport: { width, height }, deviceScaleFactor: 2, reducedMotion: 'no-preference',
    });
    const errors = [];
    let workers = 0;
    page.on('worker', () => workers++);
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.text().startsWith('WebGPU lighting')) console.warn(message.text());
    });
    await page.addInitScript(() => {
      const gl = WebGL2RenderingContext.prototype, draw = gl.drawArrays;
      const times = [];
      // Worker completion and presentation are separate events. An
      // already queued frame can be drawn during the measurement window.
      window.lightPackets = [];
      window.Worker = class extends Worker {
        constructor(...args) {
          super(...args);
          this.addEventListener('message', ({ data }) => {
            if (data?.range?.count === 1890) window.lightPackets.push([performance.now(), data.gpuLight]);
          });
        }
      };
      window.callbacks = [];
      requestAnimationFrame(function tick() {
        window.callbacks.push(performance.now());
        requestAnimationFrame(tick);
      });
      // Count the real shader path, excluding fallback and setup draws.
      const set = gl.uniform4f, locate = gl.getUniformLocation;
      const aperture = new WeakSet();
      gl.getUniformLocation = function (program, name) {
        const location = locate.call(this, program, name);
        if (name === 'aperture' && location) aperture.add(location);
        return location;
      };
      let gpu = false;
      gl.uniform4f = function (location, x, y, z, enabled) {
        if (aperture.has(location)) gpu = Boolean(enabled);
        return set.call(this, location, x, y, z, enabled);
      };
      window.shadedFrames = [];
      gl.drawArrays = function (mode, first, count) {
        const result = draw.call(this, mode, first, count);
        if (mode === this.POINTS && count === 1890) {
          times.push(performance.now());
          if (gpu) window.shadedFrames.push(times.at(-1));
        }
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
      const packets = window.lightPackets.filter(([t]) => t >= start && t < end);
      const gaps = frames.slice(1).map((t, i) => t - frames[i]).sort((a, b) => a - b);
      return {
        lightPackets: packets.length, webgpu: packets.filter(([, gpu]) => gpu).length,
        callbacks: window.callbacks.filter(t => t >= start && t < end).length,
        shaded: window.shadedFrames.filter(t => t >= start && t < end).length,
        gapsOver25ms: gaps.filter(ms => ms > 25).length,
        frames: frames.length, seconds: (end - start) / 1000,
        fps: frames.length * 1000 / (end - start),
        medianMs: gaps[Math.floor(gaps.length / 2)], p95Ms: gaps[Math.floor(gaps.length * 0.95)],
      };
    });
    assert.deepEqual(errors, []);
    assert.ok(result.frames > 1, 'Expected an animated, fully grown WebGL scene');
    if (workers) assert.equal(result.shaded, result.frames, 'Full frames must use the wire shader');
    if (process.argv.includes('--require-webgpu')) {
      assert.ok(result.webgpu > 0, 'WebGPU compute lighting did not run');
      assert.equal(result.webgpu, result.lightPackets, 'Lighting fell back to CPU during measurement');
    }
    console.log(JSON.stringify({ width, height, deviceScaleFactor: 2, workers, loadThreads: load.length, ...result }));
    await page.close();
  }
} finally {
  await Promise.all(load.map(worker => worker.terminate()));
  await browser.close();
  server.close();
}

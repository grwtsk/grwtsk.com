// Replay the same production worker inputs against WebGPU and Wasm.
// Run separately from the timing test. The copies here are intentional.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createStaticServer } from '../server.mjs';

const { chromium } = await import(pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE)).href);
const browser = await chromium.launch({
  headless: true,
  args: ['--enable-gpu', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])],
});
const server = createStaticServer();
server.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const page = await browser.newPage({ viewport: { width: 1187, height: 850 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/frame-worker-*.js?reference', route => route.fulfill({
    contentType: 'text/javascript',
    body: "Object.defineProperty(navigator, 'gpu', { value: undefined }); importScripts(location.pathname);",
  }));
  await page.addInitScript(() => {
    const Native = Worker;
    let reference, ready, selected, total, sent = 0, gpu, cpu;
    window.comparisons = [];
    function compare() {
      if (!gpu || !cpu) return;
      const { range, profiles, counts, lattice } = gpu;
      const differences = {};
      const scaled = (a, b) => Math.abs(a - b) / Math.max(1, Math.abs(b));
      function check(key, begin, end) {
        if (begin === end) return;
        const a = gpu.buffers[key], b = cpu.buffers[key];
        let max = 0;
        for (let i = begin; i < end; i++) max = Math.max(max, scaled(a[i], b[i]));
        differences[key] = max;
      }
      for (const key of ['emission', 'radiance', 'ambient'])
        check(key, 3 * range.start, 3 * (range.start + range.count));
      check('0color', 0, 8 * counts[0]);
      check('0ambientStart', 0, 8 * counts[0]);
      for (const i of [1, 2]) check(i + 'ambientStart', 0, 68 * profiles[i]);
      check('rgba', 0, 4 * lattice.width * lattice.height * lattice.nz);
      differences.peak = scaled(gpu.peak, cpu.peak);
      window.comparisons.push({
        count: range.count, computed: gpu.gpuLight && !cpu.gpuLight, differences,
        sameFrame: gpu.cut.time === cpu.cut.time && range.count === cpu.range.count,
        sameProfiles: profiles.every((n, i) => n === cpu.profiles[i]),
      });
      selected = gpu = cpu = undefined;
    }
    window.Worker = class extends Native {
      constructor(url, options) {
        super(url, options);
        if (reference || !String(url).includes('frame-worker-')) return;
        reference = new Native(url + '?reference');
        reference.onmessage = ({ data }) => {
          if (!data) ready = true;
          else { cpu = data; compare(); }
        };
        this.addEventListener('message', ({ data }) => {
          if (selected && data && !gpu) { gpu = structuredClone(data); compare(); }
        });
        this.postMessage = (data, transfer) => {
          if (data.trace) {
            total = data.trace.limbs.length;
            reference.postMessage(data);
          } else if (ready && !selected && window.comparisons.length < 4 &&
                   (window.comparisons.length < 2 || data.cut.complete === total) &&
                   data.cut.edges > 0 && ++sent % 32 === 0) {
            selected = true;
            reference.postMessage(data);
          }
          super.postMessage(data, transfer);
        };
      }
    };
  });
  await page.goto('http://127.0.0.1:' + server.address().port + '/spec-z-the-prime-spectrum-of-the-ring-of-integers/');
  await page.waitForFunction(() => window.comparisons.length === 4, null, { timeout: 90000 });
  const comparisons = await page.evaluate(() => window.comparisons);
  assert.deepEqual(errors, []);
  for (const { count, computed, differences, sameProfiles, sameFrame } of comparisons) {
    console.log({ count, computed, sameFrame, sameProfiles, differences });
    assert.ok(computed && sameFrame && sameProfiles);
    for (const [key, value] of Object.entries(differences))
      assert.ok(Number.isFinite(value) && value < 0.001, key + ' error ' + value);
  }
  assert.ok(comparisons.some(result => result.count === 1890));
} finally {
  await browser.close();
  server.close();
}

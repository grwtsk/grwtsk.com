import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createStaticServer } from '../server.mjs';

const modulePath = process.env.PLAYWRIGHT_MODULE;
assert.ok(modulePath, 'Set PLAYWRIGHT_MODULE to the installed playwright-core/index.mjs');
const { chromium } = await import(pathToFileURL(resolve(modulePath)).href);
const output = resolve(process.env.LAYOUT_ARTIFACT_DIR ?? '.layout-check');
mkdirSync(output, { recursive: true });
const server = createStaticServer(fileURLToPath(new URL('../dist/', import.meta.url)));
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;

// Record browser resources without coupling the test to the renderer or model.
// Test waits use the original frame scheduler and never enter the pending set.
function observePage(force2D) {
  const contexts = new WeakMap();
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
    if (force2D && kind === 'webgl2') return null;
    const context = getContext.call(this, kind, ...args);
    if (context) contexts.set(this, context);
    return context;
  };

  const pending = new Set();
  const request = window.requestAnimationFrame.bind(window);
  const cancel = window.cancelAnimationFrame.bind(window);
  window.requestAnimationFrame = callback => {
    const id = request(time => {
      pending.delete(id);
      callback(time);
    });
    pending.add(id);
    return id;
  };
  window.cancelAnimationFrame = id => {
    pending.delete(id);
    cancel(id);
  };

  const targets = new Map();
  const kinds = new WeakMap();
  for (const name of ['ResizeObserver', 'IntersectionObserver', 'MutationObserver']) {
    window[name] = class extends window[name] {
      observe(target, ...options) {
        super.observe(target, ...options);
        kinds.set(this, name);
        if (!targets.has(this)) targets.set(this, new Set());
        targets.get(this).add(target);
      }
      unobserve(target) {
        super.unobserve(target);
        targets.get(this)?.delete(target);
        if (!targets.get(this)?.size) targets.delete(this);
      }
      disconnect() {
        super.disconnect();
        targets.delete(this);
      }
    };
  }

  window.probe = {
    context(canvas) {
      const ctx = contexts.get(canvas);
      if (ctx instanceof CanvasRenderingContext2D) return '2d';
      if (ctx instanceof WebGL2RenderingContext && !ctx.isContextLost()) return 'webgl2';
      return 'unavailable';
    },
    resources: () => ({
      pending: pending.size,
      observers: [...targets].map(([observer, nodes]) =>
        [kinds.get(observer), ...[...nodes].map(node => node.nodeName).sort()]).sort(),
    }),
    async frames(count) {
      for (let i = 0; i < count; i++) await new Promise(request);
    },
  };
}

const screens = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
  { name: 'landscape', width: 844, height: 390 },
];

// Read composited pixels so WebGL need not preserve its drawing buffer.
// Check the whole drawing for color and the central area for moving branches.
async function capture(page, dark) {
  const clip = await page.locator('spec-z-app .drawing').boundingBox();
  const png = await page.screenshot({ clip });
  const stats = await page.evaluate(async ({ encoded, paper }) => {
    const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const { width, height } = bitmap;
    const ctx = new OffscreenCanvas(width, height).getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const prior = window.probe.pixels;
    const comparable = prior && prior.width === width && prior.height === height && prior.paper === paper;
    // Moving a thin wire by a pixel can change both its old and new pixels.
    // Compare the amount of ink in each 32px square to detect a discontinuity.
    const columns = Math.ceil(width / 32);
    const tiles = new Float64Array(columns * Math.ceil(height / 32));
    let colored = 0, background = 0, foreground = 0, changed = 0, center = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = 4 * (y * width + x);
        const value = pixels[i];
        if (value !== pixels[i + 1] || value !== pixels[i + 2]) colored++;
        if (value === paper) background++;
        if (x < width / 4 || x >= 3 * width / 4 || y < height / 6 || y >= 5 * height / 6) continue;
        center++;
        const ink = Math.abs(value - paper);
        tiles[(y >> 5) * columns + (x >> 5)] += ink;
        if (ink > 12) foreground++;
        if (comparable && Math.abs(prior.pixels[i] - value) > 8) changed++;
      }
    }
    const drift = comparable ? tiles.reduce((sum, v, i) => sum + Math.abs(v - prior.tiles[i]), 0)
      / Math.max(1, prior.tiles.reduce((sum, v) => sum + v, 0)) : null;
    window.probe.pixels = { pixels, tiles, width, height, paper };
    return { colored, background, foreground, changed, center, drift };
  }, { encoded: png.toString('base64'), paper: dark ? 0 : 255 });
  assert.equal(stats.colored, 0, 'all drawing and annotation pixels must be achromatic');
  assert.ok(stats.background > clip.width * clip.height / 4, 'expected pure black or white paper');
  assert.ok(stats.foreground > 32, 'visible branches in the center');
  return { png, ...stats };
}

async function verifyAnnotations(page) {
  const labels = await page.locator('spec-z-app .drawing').evaluate(drawing => {
    const area = drawing.getBoundingClientRect();
    const visible = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const leaders = [...drawing.querySelectorAll('svg path, svg polyline, svg line')];
    if (!leaders.some(line => visible(line) && line.getTotalLength() > 0))
      throw new Error('Missing annotation leaders');
    const labels = [];
    const occupied = [];
    for (const label of drawing.querySelectorAll('.annotation')) {
      if (!visible(label)) continue;
      const text = label.innerText.trim();
      const bounds = label.getBoundingClientRect();
      const inside = box => box.left >= area.left - 0.5 && box.right <= area.right + 0.5 &&
        box.top >= area.top - 0.5 && box.bottom <= area.bottom + 0.5;
      if (!inside(bounds)) throw new Error('Annotation outside drawing: ' + text);
      // Compare actual text runs so padding or empty flex space cannot
      // disguise clipped text or report an overlap between distant labels.
      const nodes = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      const lines = [];
      for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
        if (!node.textContent.trim() || !visible(node.parentElement)) continue;
        range.selectNodeContents(node);
        for (const box of range.getClientRects()) {
          if (!box.width || !box.height) continue;
          if (!inside(box)) throw new Error('Clipped annotation text: ' + text);
          for (const previous of occupied) {
            const other = previous.box;
            if (box.left < other.right && other.left < box.right &&
                box.top < other.bottom && other.top < box.bottom)
              throw new Error('Overlapping annotations: ' + text + ' and ' + previous.text);
          }
          lines.push({ text, box });
        }
      }
      if (lines.length) labels.push(text);
      occupied.push(...lines);
    }
    return labels;
  });
  assert.ok(labels.length >= 2, 'at least two readable annotations');
  assert.match(labels.join(' '), /generation/i);
  assert.match(labels.join(' '), /nodes/i);
}

async function verifyLayout(page, dark) {
  const { width, height } = page.viewportSize();
  const bar = width <= 560 ? 62 : 80;
  const canvas = page.locator('spec-z-app .drawing canvas');
  await canvas.waitFor();
  await page.evaluate(async () => {
    await document.fonts.ready;
    await window.probe.frames(4);
  });
  assert.equal(await page.locator('canvas').count(), 1);
  assert.equal(await canvas.getAttribute('aria-label'), 'Space colonization in three dimensions');
  assert.ok(await canvas.evaluate(el => el.getRootNode() instanceof ShadowRoot));
  assert.deepEqual(await canvas.boundingBox(), { x: 0, y: 0, width, height: height - bar });
  assert.equal(await page.locator('button, input, select, textarea, [role=button], a[href]').count(), 0);
  const footer = page.locator('body > footer');
  const mark = footer.locator('span.footer-logo');
  assert.deepEqual(await footer.boundingBox(), { x: 0, y: height - bar, width, height: bar });
  assert.deepEqual(await mark.boundingBox(), {
    x: (width - 48) / 2, y: height - (bar + 48) / 2, width: 48, height: 48,
  });
  assert.equal(await footer.evaluate(el => getComputedStyle(el).backgroundColor),
    dark ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)');
  const position = await mark.evaluate(el => getComputedStyle(el, '::before').backgroundPositionX);
  assert.equal(position, dark ? '0%' : '100%');
  await verifyAnnotations(page);
}

async function verifyReplacement(page, baseline) {
  const result = await page.locator('canvas').evaluate(async canvas => {
    const host = document.querySelector('spec-z-app');
    const footer = document.querySelector('footer');
    const logo = footer.querySelector('.footer-logo');
    const retained = () => document.querySelector('footer') === footer && footer.firstElementChild === logo;
    const old = canvas.getRootNode();
    const active = window.probe.resources();
    let lifetime;
    host.present(signal => {
      lifetime = signal;
      return document.createElement('aside');
    });
    const fresh = host.firstElementChild.shadowRoot;
    const released = old !== fresh && !old.host.isConnected && !canvas.isConnected &&
      !canvas.width && !canvas.height && fresh.childElementCount === 1 &&
      fresh.firstElementChild.matches('aside') && !lifetime.aborted && retained();
    const immediate = window.probe.resources();
    const key = new KeyboardEvent('keydown', { key: ' ', cancelable: true });
    const inert = canvas.dispatchEvent(key);
    await window.probe.frames(3);
    const later = window.probe.resources();
    host.clear();
    const empty = lifetime.aborted && !host.firstChild && !fresh.host.isConnected && retained();
    return { active, immediate, later, released, inert, empty };
  });
  assert.ok(result.active.pending > 0, 'replace during animation');
  assert.deepEqual(result.active.observers, [...baseline.observers, ['ResizeObserver', 'CANVAS']].sort());
  assert.deepEqual(result.immediate, baseline);
  assert.deepEqual(result.later, result.immediate);
  assert.ok(result.released && result.inert && result.empty, 'only the original footer and logo survive');
  assert.equal(await page.locator('.drawing, .annotation, canvas, svg, aside').count(), 0);
}

async function verifyPresentation(browser, force2D) {
  const page = await browser.newPage({
    viewport: { width: 800, height: 600 }, colorScheme: 'light', reducedMotion: 'no-preference',
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' || /content security policy/i.test(message.text()))
      errors.push(message.text());
  });
  let control = true;
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) {
      if (control && route.request().resourceType() === 'script')
        return route.fulfill({ contentType: 'text/javascript', body: '' });
      return route.continue();
    }
    errors.push('Unexpected external request to ' + url.origin);
    return route.abort();
  });
  // Measure browser automation on the same document with no application
  // script. Playwright may install its own observer on the document.
  await page.addInitScript(observePage, force2D);
  assert.equal((await page.goto(origin)).status(), 200);
  await page.screenshot();
  const baseline = await page.locator('spec-z-app').evaluate(host => {
    if (host.firstChild) throw new Error('Control document mounted a presentation');
    return window.probe.resources();
  });
  console.log('Browser control without application code', baseline);
  assert.equal(baseline.pending, 0);
  for (const observer of baseline.observers) assert.deepEqual(observer, ['MutationObserver', '#document']);
  control = false;
  await page.reload();
  await verifyLayout(page, false);
  const canvas = page.locator('spec-z-app canvas');
  const context = await canvas.evaluate(el => window.probe.context(el));
  assert.equal(context, force2D ? '2d' : 'webgl2');
  await capture(page, false);
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => window.probe.frames(6));
    const { changed, center, drift } = await capture(page, false);
    console.log(context, { changed, center, drift });
    assert.ok(changed > 16, 'branches must move');
    assert.ok(drift !== null && drift < 0.25, 'the projected branches must stay locally continuous');
    await verifyAnnotations(page);
  }
  await verifyReplacement(page, baseline);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  for (const { name, width, height } of screens) {
    await page.setViewportSize({ width, height });
    for (const colorScheme of ['light', 'dark']) {
      const dark = colorScheme === 'dark';
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await verifyLayout(page, dark);
      const still = await capture(page, dark);
      await page.evaluate(() => window.probe.frames(6));
      assert.ok(still.png.equals((await capture(page, dark)).png), name + ' reduced motion should be still');
      assert.equal(await page.evaluate(() => window.probe.resources().pending), 0);
      if (!force2D)
        await page.screenshot({ path: join(output, 'colonization-' + name + '-' + colorScheme + '.png') });
    }
  }
  assert.deepEqual(errors, [], 'browser errors in ' + context);
  await page.close();
}

let browser;
try {
  browser = await chromium.launch({
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--disable-lcd-text', '--force-color-profile=srgb'],
  });
  await verifyPresentation(browser, false);
  await verifyPresentation(browser, true);
  console.log('Verified WebGL2 and Canvas2D rendering, monochrome annotations, motion and clean replacement.');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}

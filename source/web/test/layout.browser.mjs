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
const shell = fileURLToPath(new URL('../.shell/', import.meta.url));
const server = createStaticServer(shell, async () => ({ date: '2026-12-01', count: 21 }));
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const permalink = origin + '/spec-z-the-prime-spectrum-of-the-ring-of-integers/';
const screens = [
  { name: 'desktop', viewport: { width: 1440, height: 900 } },
  { name: 'mobile', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  { name: 'landscape', viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true },
];

async function verifyShell(page, dark) {
  const { width, height } = page.viewportSize();
  const bar = width <= 560 ? 62 : 80;
  const footer = page.locator('body > footer');
  const mark = page.locator('body > footer > span.footer-logo');
  assert.deepEqual(await footer.boundingBox(), { x: 0, y: height - bar, width, height: bar });
  assert.deepEqual(await mark.boundingBox(), {
    x: (width - 48) / 2, y: height - (bar + 48) / 2, width: 48, height: 48,
  });
  const sprite = await mark.evaluate((el) => {
    const style = getComputedStyle(el, '::before');
    return [style.backgroundImage, style.backgroundPositionX];
  });
  assert.match(sprite[0], /mark-[\w-]+\.webp/);
  assert.equal(sprite[1], dark ? '0%' : '100%');
  assert.equal(await mark.getAttribute('role'), 'img');
  assert.equal(await page.locator('main > spec-z-app:empty').count(), 1);
  assert.equal(await page.locator('.annotation, svg, button, canvas, input, select, textarea, a[href], [role=button], [data-action]').count(), 0);
  const snapshot = await page.evaluate(() => ({
    tags: Array.from(document.body.querySelectorAll('*'), el => el.localName),
    text: document.body.innerText.trim(),
    size: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
    colors: ['html', 'body', 'main', 'spec-z-app', 'footer'].map(
      selector => getComputedStyle(document.querySelector(selector)).backgroundColor,
    ),
    focusable: Array.from(document.body.querySelectorAll('*')).filter(el => el.tabIndex >= 0).length,
  }));
  assert.deepEqual(snapshot, {
    tags: ['main', 'spec-z-app', 'footer', 'span'], text: '', size: [width, height],
    colors: Array(5).fill(dark ? 'rgb(30, 30, 30)' : 'rgb(255, 255, 255)'), focusable: 0,
  });
}

// These test stylesheets are served only by Playwright. Both contain a
// deliberate collision with the shell so a global CSS leak is observable.
async function verifyReplacement(page) {
  for (const key of ['first', 'second']) {
    await page.route(origin + '/fixture-' + key + '.css', route => route.fulfill({
      contentType: 'text/css',
      body: '.probe { --' + key + ': yes; } footer, .footer-logo { display: none; }',
    }));
  }
  const result = await page.evaluate(async () => {
    const host = document.querySelector('spec-z-app');
    const footer = document.querySelector('footer');
    const mark = footer.querySelector('.footer-logo');
    const calls = [];
    const aborts = [];
    const ping = () => document.dispatchEvent(new Event('test-ping'));
    function check(condition, message) {
      if (!condition) throw new Error(message);
    }
    function verifyIdentity() {
      check(footer === document.querySelector('footer') && mark === footer.firstElementChild,
        'Footer or logo was replaced');
      check(footer.offsetHeight > 0 && mark.offsetWidth === 48, 'Styles escaped the view');
    }
    async function mount(key, tag) {
      let lifetime;
      const view = document.createElement(tag);
      view.className = 'probe';
      host.present((signal) => {
        lifetime = signal;
        signal.addEventListener('abort', () => aborts.push(key));
        document.addEventListener('test-ping', () => calls.push(key), { signal });
        view.addEventListener('click', () => calls.push(key + '-click'), { signal });
        return view;
      }, '/fixture-' + key + '.css');
      const root = host.firstElementChild.shadowRoot;
      const link = root.querySelector('link[rel=stylesheet]');
      check(root.contains(view) && link && !lifetime.aborted, 'Incomplete presentation');
      if (!link.sheet) await new Promise((resolve, reject) => {
        link.addEventListener('load', resolve, { once: true });
        link.addEventListener('error', () => reject(new Error('Fixture CSS failed')), { once: true });
      });
      const style = getComputedStyle(view);
      const other = key === 'first' ? 'second' : 'first';
      check(style.getPropertyValue('--' + key).trim() === 'yes', 'View CSS missing');
      check(!style.getPropertyValue('--' + other), 'Previous CSS survived');
      verifyIdentity();
      ping();
      view.click();
      return { view, link, root, lifetime };
    }
    function verifyReleased({ view, link, lifetime }) {
      check(lifetime.aborted && !view.isConnected && !link.isConnected, 'View did not release');
      view.click(); // The removed element must no longer own a click handler.
    }
    for (let i = 0; i < 2; i++) {
      const a = await mount('first', 'button');
      const b = await mount('second', 'canvas');
      check(a.root !== b.root && !b.root.querySelector('button'), 'Shadow tree was reused');
      verifyReleased(a);
      host.clear();
      host.clear();
      verifyReleased(b);
      ping();
      // Detaching the old view from its dead shadow root cannot make it fresh.
      a.view.remove();
      let reused = false;
      try {
        host.present(() => a.view);
        reused = true;
      } catch (error) {
        if (!(error instanceof TypeError)) throw error;
      }
      check(!reused, 'An expired view was mounted a second time');
      check(!host.childNodes.length, 'Clear left a surface behind');
      verifyIdentity();
    }
    return { calls, aborts };
  });
  const round = ['first', 'first-click', 'second', 'second-click'];
  assert.deepEqual(result.calls, [...round, ...round]);
  assert.deepEqual(result.aborts, ['first', 'second', 'first', 'second']);
}

let browser;
try {
  browser = await chromium.launch({ headless: true });
  for (const { name, ...config } of screens) {
    const page = await browser.newPage(config);
    const errors = [];
    const assets = new Set();
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error' || /content security policy/i.test(message.text()))
        errors.push(message.text());
    });
    await page.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) {
        errors.push('Unexpected external request to ' + url.origin);
        return route.abort();
      }
      if (!request.isNavigationRequest()) assets.add(url.pathname);
      return route.continue();
    });
    for (const dark of [false, true]) {
      await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
      const path = dark ? '/index.html?reading=light&view=chamber&play=1#monitor' : '/';
      assert.equal((await page.goto(origin + path)).status(), 200);
      assert.equal(page.url(), permalink + (dark ? '?reading=light&view=chamber&play=1#monitor' : ''));
      await page.waitForSelector('spec-z-app:defined', { state: 'attached' });
      assert.equal(await page.evaluate(() => !!(customElements.get('chamber-view') || customElements.get('locus-stage'))), false);
      await verifyShell(page, dark);
      const { width, height } = config.viewport;
      if (config.hasTouch) await page.touchscreen.tap(width / 2, height - 35);
      else await page.mouse.click(width / 2, height - 35);
      await page.keyboard.press('Space');
      await page.keyboard.press('Enter');
      await verifyShell(page, dark);
      await page.screenshot({ path: join(output, name + (dark ? '-dark.png' : '-home.png')) });
    }
    assert.equal(assets.size, 3, 'Only the shell module, stylesheet and logo may load: ' + [...assets]);
    for (const path of assets) assert.match(path, /^\/assets\/(?:index-[\w-]+\.(?:js|css)|mark-[\w-]+\.webp)$/);
    await verifyReplacement(page);
    await verifyShell(page, true);
    assert.deepEqual(errors, [], name + ' browser errors');
    await page.close();
  }
  const page = await browser.newPage({ viewport: screens[0].viewport, javaScriptEnabled: false, colorScheme: 'dark' });
  await page.goto(origin);
  assert.equal(page.url(), permalink);
  await verifyShell(page, true);
  for (const path of ['/monitor/', '/events', '/src/main.js', '/affine.wasm', '/spectrum/freq-00.bin']) {
    assert.equal((await page.request.head(origin + path)).status(), 404, path);
  }
  await page.close();
  console.log('Verified empty startup, inert logo, isolated presentation swaps and scriptless layout.');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}

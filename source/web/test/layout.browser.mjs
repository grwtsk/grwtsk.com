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
    { name: 'mobile', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
  ]) {
    const page = await browser.newPage(config);
    await page.route('https://**/*', route => route.abort());
    await page.goto(origin);
    const main = page.locator('main');
    const footer = page.locator('footer');
    const logo = footer.getByRole('button', { name: 'Reading settings' });
    const dialog = footer.getByRole('dialog');
    const verify = async () => {
      const geometry = await page.evaluate(() => {
        const main = document.querySelector('main'), footer = document.querySelector('footer');
        const m = main.getBoundingClientRect(), f = footer.getBoundingClientRect();
        return { main: { x: m.x, y: m.y, width: m.width, bottom: m.bottom, height: m.height },
          footer: { x: f.x, y: f.y, width: f.width, bottom: f.bottom, height: f.height },
          mainColor: getComputedStyle(main).backgroundColor, footerColor: getComputedStyle(footer).backgroundColor,
          bodyColor: getComputedStyle(document.body).backgroundColor, width: innerWidth, height: innerHeight,
          children: main.children.length, text: main.textContent.trim(),
          scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight };
      });
      assert.equal(geometry.children, 0);
      assert.equal(geometry.text, '');
      assert.equal(geometry.mainColor, 'rgb(255, 255, 0)');
      assert.equal(geometry.footerColor, geometry.bodyColor);
      assert.notEqual(geometry.footerColor, geometry.mainColor);
      assert.equal(geometry.main.x, 0);
      assert.equal(geometry.main.y, 0);
      assert.equal(geometry.main.width, geometry.width);
      assert.ok(geometry.main.height > 0 && geometry.footer.height > 0);
      assert.ok(Math.abs(geometry.main.bottom - geometry.footer.y) < 1);
      assert.ok(Math.abs(geometry.footer.bottom - geometry.height) < 1);
      assert.equal(geometry.footer.width, geometry.width);
      assert.ok(geometry.scrollWidth <= geometry.width + 1);
      assert.ok(geometry.scrollHeight <= geometry.height + 1);
      assert.ok(await logo.isVisible());
      assert.ok(await footer.getByRole('link', { name: /grwtsk\/math/i }).isVisible());
    };
    await verify();
    await page.screenshot({ path: join(output, config.name + '-home.png') });
    await logo.click();
    await dialog.waitFor({ state: 'visible' });
    await dialog.locator('#reading-choice').selectOption('light');
    await dialog.getByRole('button', { name: 'Done' }).click();
    await verify();
    await logo.click();
    await dialog.locator('#reading-choice').selectOption('dark');
    await dialog.getByRole('button', { name: 'Done' }).click();
    await verify();
    await page.reload();
    await verify();
    await page.close();
  }
  const scriptless = await browser.newPage({ javaScriptEnabled: false });
  await scriptless.route('https://**/*', route => route.abort());
  await scriptless.goto(origin);
  assert.equal(await scriptless.locator('main').count(), 1);
  assert.equal(await scriptless.locator('main > *').count(), 0);
  assert.ok(await scriptless.locator('footer .footer-logo').isVisible());
  await scriptless.close();
  console.log('Verified blank yellow main and preserved footer on desktop and mobile.');
} finally {
  if (browser) await browser.close();
  await close();
}

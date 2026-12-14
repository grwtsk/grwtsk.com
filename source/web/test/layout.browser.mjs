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
    await page.route('https://**/*', route => route.abort());
    await page.goto(origin);
    const main = page.locator('main');
    const footer = page.locator('footer');
    const logo = footer.getByRole('img', { name: 'GRWTSK logo' });
    const verify = async () => {
      await page.evaluate(() => document.fonts.ready);
      const geometry = await page.evaluate(() => {
        const main = document.querySelector('main'), footer = document.querySelector('footer');
        const m = main.getBoundingClientRect(), f = footer.getBoundingClientRect();
        const l = footer.querySelector('.footer-logo').getBoundingClientRect();
        const heading = main.querySelector('h1'), h = heading.getBoundingClientRect();
        const reading = main.querySelector('.home-reading').getBoundingClientRect();
        return { main: { x: m.x, y: m.y, width: m.width, bottom: m.bottom, height: m.height },
          footer: { x: f.x, y: f.y, width: f.width, bottom: f.bottom, height: f.height },
          logo: { x: l.x, y: l.y, width: l.width, height: l.height },
          heading: { x: h.x, y: h.y, width: h.width, height: h.height, bottom: h.bottom },
          headingCount: main.querySelectorAll('h1').length, headingFont: getComputedStyle(heading).fontFamily,
          mainScrollHeight: main.scrollHeight, mainClientHeight: main.clientHeight,
          mainColor: getComputedStyle(main).backgroundColor, footerColor: getComputedStyle(footer).backgroundColor,
          footerInk: getComputedStyle(footer).color, width: innerWidth, height: innerHeight,
          children: main.children.length, text: heading.textContent,
          readingCenter: reading.y + reading.height / 2,
          scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight };
      });
      assert.equal(geometry.children, 1);
      assert.equal(geometry.headingCount, 1);
      assert.equal(geometry.text, 'Meth is cheaper than booze and booze is cheaper than a copay, said Fresno to me.');
      assert.equal(await main.locator('p').first().innerText(), 'Meet this person where they are with zero-barrier options:');
      const help = main.getByRole('link', { name: 'Help.', exact: true });
      assert.ok(await help.isVisible());
      assert.ok(await help.isEnabled());
      assert.equal(await help.getAttribute('target'), '_blank');
      assert.equal(new URL(await help.getAttribute('href')).origin, 'https://www.google.com');
      assert.match(geometry.headingFont, /Google Sans Flex/);
      if (geometry.mainScrollHeight <= geometry.mainClientHeight + 1) {
        assert.ok(Math.abs(geometry.readingCenter - (geometry.main.y + geometry.main.height / 2)) < 1, 'reading is vertically centered in the main area');
      }
      assert.ok(geometry.heading.x >= 0 && geometry.heading.x + geometry.heading.width <= geometry.width + 1);
      assert.ok(await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].some(font => font.family.replace(/"/g, '') === 'Google Sans Flex' && font.status === 'loaded'); }), 'local Google Sans Flex loaded');
      assert.equal(geometry.mainColor, 'rgb(255, 228, 92)');
      assert.equal(geometry.footerColor, geometry.mainColor);
      assert.equal(geometry.footerInk, 'rgb(32, 32, 32)');
      assert.equal(geometry.main.x, 0);
      assert.equal(geometry.main.y, 0);
      assert.equal(geometry.main.width, geometry.width);
      assert.ok(geometry.main.height > 0 && geometry.footer.height > 0);
      assert.ok(Math.abs(geometry.main.bottom - geometry.footer.y) < 1);
      assert.ok(Math.abs(geometry.footer.bottom - geometry.height) < 1);
      assert.equal(geometry.footer.width, geometry.width);
      assert.ok(Math.abs(geometry.logo.x + geometry.logo.width / 2 - (geometry.footer.x + geometry.footer.width / 2)) < 1, 'logo is horizontally centered');
      assert.equal(geometry.logo.width, 48);
      assert.equal(geometry.logo.height, 48);
      assert.ok(geometry.scrollWidth <= geometry.width + 1);
      assert.ok(geometry.scrollHeight <= geometry.height + 1);
      assert.ok(await logo.isVisible());
      assert.equal(await footer.locator('a, button, dialog, select, [tabindex]').count(), 0);
      assert.equal(await page.locator('dialog').count(), 0);
    };
    await verify();
    await page.screenshot({ path: join(output, config.name + '-home.png') });
    await logo.click();
    await verify();
    await page.emulateMedia({ colorScheme: 'dark' });
    await verify();
    await page.reload();
    await verify();
    await page.close();
  }
  const scriptless = await browser.newPage({ javaScriptEnabled: false });
  await scriptless.route('https://**/*', route => route.abort());
  await scriptless.goto(origin);
  assert.equal(await scriptless.locator('main').count(), 1);
  assert.equal(await scriptless.locator('main h1').count(), 1);
  assert.ok(await scriptless.locator('footer .footer-logo').isVisible());
  await scriptless.close();
  console.log('Verified centered story, Google Help link and logo-only yellow footer.');
} finally {
  if (browser) await browser.close();
  await close();
}

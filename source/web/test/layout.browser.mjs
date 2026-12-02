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
const server = createStaticServer().listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
let browser;
const close = () => new Promise(resolve => server.close(resolve));
function near(actual, expected, label, tolerance = 0.15) {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': expected ' + expected + ', got ' + actual);
}
async function verifyAnalytics(page) {
  await page.waitForFunction(() => window.__gtmTestLoaded === true, { timeout: 5000 });
  const analytics = await page.evaluate(() => ({
    initialized: window.__gtmTestInitialized,
    violations: window.__gtmTestViolations,
    loaders: document.querySelectorAll('script[src="https://www.googletagmanager.com/gtm.js?id=GTM-TMB9CVJW"]').length
  }));
  assert.equal(analytics.initialized, true, 'dataLayer must exist before the tag loader executes');
  assert.equal(analytics.loaders, 1);
  assert.deepEqual(analytics.violations, [], 'CSP must allow the approved bootstrap and loader');
}
async function inspect(page) {
  return page.evaluate(() => {
    const capture = selector => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const r = element.getBoundingClientRect();
      const css = getComputedStyle(element);
      return {
        x: r.x, y: r.y, width: r.width, height: r.height, bottom: r.bottom, right: r.right,
        font: css.fontFamily, size: parseFloat(css.fontSize),
        borderWidth: css.borderWidth, shadow: css.boxShadow
      };
    };
    return {
      viewport: document.documentElement.clientWidth,
      defaultSize: parseFloat(getComputedStyle(document.documentElement).fontSize),
      scrollWidth: document.documentElement.scrollWidth,
      title: capture('h1'), subtitle: capture('main h1 + .home-subtitle'),
      footer: capture('footer'), logo: capture('.footer-logo'),
      copyright: capture('footer > span'), footerLink: capture('footer > a'),
      titleCount: document.querySelectorAll('h1').length,
      canonical: document.querySelector('link[rel=canonical]')?.href
    };
  });
}
async function verifyHomepageReading(page, dark) {
  const main = page.getByRole('main');
  const heading = main.getByRole('heading', { level: 1 });
  const notice = 'This site contains ' + (dark ? 'dark' : 'light') + ' imagery throughout.';
  const original = 'A doctor tried to kill me. I bled so.';
  const violentWords = /\b(kill|bled)\b/i;
  const visibleHeading = (await heading.innerText()).replace(/\s+/g, ' ').trim();
  const accessible = await main.ariaSnapshot();
  assert.equal((await main.locator('.home-subtitle').innerText()).replace(/\s+/g, ' ').trim(), notice);
  assert.ok(accessible.includes(notice), 'the spoken disclaimer matches the active theme');
  if (dark) {
    assert.equal(visibleHeading, original);
    assert.equal(await main.getByRole('heading', { name: original, exact: true }).count(), 1);
  } else {
    assert.equal(visibleHeading, 'A doctor tried to put out my light. How it poured from me.');
    assert.equal(await main.getByRole('heading', { name: visibleHeading, exact: true }).count(), 1,
      'assistive technology reads the same prose shown on screen');
    assert.equal(await heading.getByRole('img').count(), 0);
    assert.doesNotMatch(await main.innerText(), violentWords, 'light-mode visible text');
    assert.doesNotMatch(accessible, violentWords, 'light-mode accessibility tree');
    assert.doesNotMatch(accessible, /dark imagery/);
  }
}
async function verifyLogoBalance(page, box, label) {
  // Include one column of the surrounding footer as a reference for each row.
  const png = await page.screenshot({
    scale: 'css',
    clip: { x: Math.round(box.x) - 1, y: Math.round(box.y), width: box.width + 1, height: box.height }
  });
  const { center, leftShare } = await page.evaluate(async base64 => {
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
    context.drawImage(image, 0, 0);
    const { width, height, data } = context.getImageData(0, 0, image.width, image.height);
    image.close();
    const logoWidth = width - 1;
    const luminance = i => 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    let contrast = 0, left = 0, moment = 0;
    for (let y = 0; y < height; y++) {
      const row = 4 * y * width;
      const background = luminance(row);
      for (let x = 0; x < logoWidth; x++) {
        const weight = Math.abs(luminance(row + 4 * (x + 1)) - background);
        contrast += weight;
        moment += weight * (x + 0.5);
        if (x < logoWidth / 2) left += weight;
      }
    }
    if (contrast === 0) throw new Error('The footer logo is invisible');
    return { center: moment / contrast, leftShare: left / contrast };
  }, png.toString('base64'));
  near(center, box.width / 2, label + ' horizontal center of visible contrast', 2);
  near(leftShare, 0.5, label + ' fraction of visible contrast in the left half', 0.1);
}
async function validateHomepage(page, home, config) {
  assert.equal(home.titleCount, 1);
  near(home.title.size, 96, 'one-inch homepage type');
  assert.match(home.title.font, /(?:^|,\s*)serif(?:\s*,|$)/i);
  assert.ok(home.subtitle, 'the disclaimer must immediately follow the heading');
  assert.match(home.subtitle.font, /(?:^|,\s*)serif(?:\s*,|$)/i);
  near(home.subtitle.size, home.defaultSize, 'subtitle uses the browser default font size');
  assert.ok(home.subtitle.y >= home.title.bottom - .15, 'subtitle appears below the statement');
  assert.equal(home.canonical, 'https://grwtsk.com/');
  assert.ok(home.scrollWidth <= home.viewport + 1, 'homepage must fit horizontally');
  near(home.logo.width, 48, 'half-inch logo width');
  near(home.logo.height, 48, 'half-inch logo height');
  assert.ok(home.logo.right <= home.copyright.x, 'logo must be left of the copyright');
  assert.ok(home.logo.y >= home.footer.y && home.logo.bottom <= home.footer.bottom);
  const textTop = Math.min(home.copyright.y, home.footerLink.y);
  const textBottom = Math.max(home.copyright.bottom, home.footerLink.bottom);
  near(home.logo.y + home.logo.height / 2, (textTop + textBottom) / 2, 'logo centered with footer text', 1);
  near(home.footer.x, 0, 'left edge of footer');
  near(home.footer.right, home.viewport, 'right edge of footer');
  assert.equal(home.footer.borderWidth, '0px', 'footer has no border');
  const gutter = config.width <= 560 ? 20 : 24;
  near(home.logo.x, gutter + 8, '48px logo centered in its 64px slot');
  near(home.copyright.x - home.logo.right, 24, 'space from the logo to the copyright');
  assert.match(home.footer.shadow, / 48px 48px$/, 'half-inch shadow blur and spread');
  const shadowColor = home.footer.shadow.match(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+) \/ ([\d.]+)\)/);
  assert.ok(shadowColor, 'shadow retains its low-alpha sRGB color');
  near(Number(shadowColor[4]), .0087, 'shadow opacity', .000001);
  assert.ok(shadowColor.slice(1, 4).every(channel => config.dark ? Number(channel) > .7 : Number(channel) < .3),
    'shadow contrasts with the active color scheme');
  near(home.footer.bottom, page.viewportSize().height, 'footer at bottom of viewport');

  const button = page.getByRole('button', { name: 'Site analytics', exact: true });
  const tip = page.locator('#analytics-tip');
  const sprite = await button.evaluate(async element => {
    const css = getComputedStyle(element);
    const requests = performance.getEntriesByType('resource').filter(entry =>
      css.backgroundImage.includes(entry.name)
    );
    if (requests.length !== 1) throw new Error('Expected one logo request, observed ' + requests.length);
    const image = new Image();
    image.src = requests[0].name;
    await image.decode();
    return { url: image.src, width: image.naturalWidth, height: image.naturalHeight,
      position: css.backgroundPositionX, verticalPosition: css.backgroundPositionY, size: css.backgroundSize };
  });
  assert.match(new URL(sprite.url).pathname, /\.webp$/i);
  assert.equal(sprite.width, 423);
  assert.equal(sprite.height, 212);
  assert.equal(sprite.position, config.dark ? '100%' : '0%');
  assert.equal(sprite.verticalPosition, '50%');
  assert.equal(sprite.size, '200%');
  await verifyLogoBalance(page, home.logo, config.name);
  await verifyHomepageReading(page, config.dark);
  await page.emulateMedia({ colorScheme: config.dark ? 'light' : 'dark' });
  await verifyLogoBalance(page, home.logo, config.name + ' after theme change');
  await verifyHomepageReading(page, !config.dark);
  await page.emulateMedia({ media: 'print', colorScheme: 'dark' });
  await verifyHomepageReading(page, false);
  await page.emulateMedia({ media: 'screen', colorScheme: config.dark ? 'dark' : 'light' });
  assert.ok(await tip.isHidden());
  await button.focus();
  assert.ok(await tip.isVisible(), 'keyboard focus reveals the tooltip');
  const bounds = await tip.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.y >= 0);
  assert.ok(bounds.x + bounds.width <= home.viewport && bounds.y + bounds.height <= home.logo.y + 1);
  await page.screenshot({ path: join(output, config.name + '-tooltip.png') });
  await page.keyboard.press('Escape');
  assert.ok(await tip.isHidden());
  await page.keyboard.press('Enter');
  assert.ok(await tip.isVisible());
  await page.keyboard.press('Tab');
  assert.ok(await tip.isHidden(), 'moving focus dismisses the tooltip');
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) {
    await button.tap();
    assert.ok(await tip.isVisible(), 'tap reveals the tooltip');
    await button.tap();
    assert.ok(await tip.isHidden(), 'tapping again dismisses the tooltip');
    await button.tap();
    await page.locator('main').tap({ position: { x: 2, y: 2 } });
    assert.ok(await tip.isHidden(), 'tapping outside dismisses the tooltip');
  } else {
    await button.hover();
    assert.ok(await tip.isVisible());
    await tip.hover();
    assert.ok(await tip.isVisible(), 'tooltip can itself be hovered');
    await page.keyboard.press('Escape');
    assert.ok(await tip.isHidden());
  }

  // Force the heading to extend beyond the viewport to exercise scrolling at every size.
  await page.evaluate(() => {
    const heading = document.querySelector('main h1');
    for (let i = 0; i < 10; i++) heading.append(document.createElement('br'), 'More text');
    document.querySelector('.home-subtitle').scrollIntoView({ block: 'end' });
  });
  const scrolled = await inspect(page);
  near(scrolled.logo.y, home.logo.y, 'logo remains anchored while scrolling');
  near(scrolled.footer.y, home.footer.y, 'footer remains anchored while scrolling');
  assert.ok(scrolled.subtitle.bottom <= scrolled.footer.y + 1, 'disclaimer can scroll clear of the footer');
}

try {
  browser = await chromium.launch({ headless: true });
  for (const config of [
    { name: 'desktop-light', width: 1440, height: 1050, dark: false, density: 1 },
    { name: 'mobile-light', width: 390, height: 844, dark: false, density: 2 },
    { name: 'mobile-dark', width: 390, height: 844, dark: true, density: 3 },
    { name: 'narrow-dark', width: 320, height: 780, dark: true, density: 4 }
  ]) {
    const page = await browser.newPage({
      viewport: { width: config.width, height: config.height },
      colorScheme: config.dark ? 'dark' : 'light', deviceScaleFactor: config.density,
      reducedMotion: 'reduce', hasTouch: config.width <= 560
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // Never send real analytics events from CI. Only the exact GTM request
    // receives a local test double; all other external requests are blocked.
    await page.route('**/*', async route => {
      const url = route.request().url();
      if (url === 'https://www.googletagmanager.com/gtm.js?id=GTM-TMB9CVJW') {
        return route.fulfill({
          contentType: 'application/javascript',
          body: "window.__gtmTestInitialized = Array.isArray(window.dataLayer) && typeof window.gtag === 'function' && Array.from(window.dataLayer[0] || [])[0] === 'js'; window.__gtmTestLoaded = true;"
        });
      }
      if (url.startsWith(origin + '/')) return route.continue();
      return route.abort();
    });
    await page.addInitScript(() => {
      window.__gtmTestViolations = [];
      document.addEventListener('securitypolicyviolation', e => window.__gtmTestViolations.push(e.violatedDirective + ': ' + e.blockedURI));
    });
    const response = await page.goto(origin + '/', { waitUntil: 'load' });
    assert.equal(response.status(), 200);
    await page.evaluate(() => document.fonts.ready);
    await verifyAnalytics(page);
    const home = await inspect(page);
    await page.screenshot({ path: join(output, config.name + '-home.png') });
    await validateHomepage(page, home, config);
    assert.deepEqual(errors, []);
    await page.close();
    console.log('Verified homepage layout: ' + config.name);
  }
} finally {
  if (browser) await browser.close();
  await close();
}

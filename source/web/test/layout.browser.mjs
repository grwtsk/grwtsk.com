import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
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
const articlesDirectory = new URL('../dist/articles/', import.meta.url);
const articleFolder = existsSync(articlesDirectory)
  ? readdirSync(articlesDirectory, { withFileTypes: true }).find(entry => entry.isDirectory())
  : undefined;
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
        font: css.fontFamily, size: parseFloat(css.fontSize), line: parseFloat(css.lineHeight),
        top: parseFloat(css.paddingTop), marginTop: parseFloat(css.marginTop),
        marginBottom: parseFloat(css.marginBottom), bottomPadding: parseFloat(css.paddingBottom),
        borderBottom: parseFloat(css.borderBottomWidth), borderTop: parseFloat(css.borderTopWidth),
        background: css.backgroundColor, color: css.color, display: css.display
      };
    };
    const metadata = [...document.querySelectorAll('.entry-meta dl > div')];
    return {
      viewport: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      body: capture('body'), main: capture('main'), meta: capture('.entry-meta'),
      title: capture('h1'), intro: capture('.letter-body h1 + p'),
      section: capture('.letter-body h2'), footer: capture('footer'),
      logo: capture('.footer-logo'), copyright: capture('footer > span'), back: capture('.return'),
      rows: metadata.map(row => {
        const rect = row.getBoundingClientRect();
        const dt = row.querySelector('dt'), dd = row.querySelector('dd');
        return { y: rect.y, bottom: rect.bottom, label: dt.textContent, value: dd.textContent.trim() };
      }),
      article: document.querySelector('article')?.dataset.slug ?? null,
      titleCount: document.querySelectorAll('h1').length,
      canonical: document.querySelector('link[rel=canonical]')?.href,
      mainEntity: JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent)['@graph']
        .find(node => node['@type'] === 'Article')?.['@id']
    };
  });
}
function validateArticle(m, mobile, dark) {
  const width = mobile ? m.viewport - 40 : Math.min(m.viewport - 48, 720);
  near(m.main.width, width, 'reading column');
  near(m.main.x, (m.viewport - width) / 2, 'centered reading column');
  near(m.footer.width, width, 'footer column');
  near(m.footer.x, m.main.x, 'aligned footer');
  near(m.main.top, mobile ? 30 : 64, 'top inset');
  near(m.body.size, mobile ? 17 : 19, 'body font size');
  near(m.body.line, mobile ? 17 * 1.65 : 19 * 1.68, 'body line height');
  assert.match(m.body.font, /Georgia/i);
  assert.equal(m.body.background, dark ? 'rgb(21, 21, 21)' : 'rgb(255, 255, 255)');
  assert.equal(m.body.color, dark ? 'rgb(237, 237, 237)' : 'rgb(32, 32, 32)');
  near(m.footer.size, 14, 'footer font size');
  near(m.footer.marginTop, 64, 'footer spacing');
  near(m.footer.top, 22, 'footer padding');
  near(m.footer.borderTop, 1, 'footer rule');
  assert.equal(m.titleCount, 1);
  assert.ok(m.scrollWidth <= m.viewport + 1, 'page must not horizontally overflow');
  assert.ok(m.article);
  assert.equal(m.logo, null);
  near(m.meta.x, m.main.x, 'metadata column');
  near(m.meta.y, m.main.top, 'metadata top');
  near(m.meta.size, 14, 'metadata font size');
  near(m.meta.line, 22.4, 'metadata line height');
  near(m.meta.bottomPadding, 20, 'metadata padding');
  near(m.meta.borderBottom, 1, 'metadata bottom rule');
  near(m.title.y - m.meta.bottom, mobile ? 28 : 38, 'metadata/title separation');
  near(m.title.size, Math.max(28, Math.min(m.viewport * .042, 36)), 'title size', 1);
  near(m.title.line, m.title.size * 1.2, 'title line height');
  near(m.title.marginBottom, 24, 'title margin');
  if (m.intro) {
    near(m.intro.line, m.body.size * 1.48, 'intro line height');
    near(m.intro.marginBottom, 32, 'intro margin');
  }
  if (m.section) {
    near(m.section.size, 21.6, 'section font size');
    near(m.section.marginTop, mobile ? 36 : 44, 'section spacing');
    near(m.section.marginBottom, 18, 'section margin');
  }
  assert.deepEqual(m.rows.map(row => row.label), ['Status:', 'Send history:', 'Responses:']);
  for (let i = 1; i < m.rows.length; i++) {
    assert.ok(m.rows[i].y >= m.rows[i-1].bottom - .15, 'metadata rows must be stacked without overlap');
  }
  assert.equal(m.mainEntity, 'https://grwtsk.com/articles/' + m.article + '/#article');
}
async function validateHomepage(page, home, config) {
  assert.equal(home.titleCount, 1);
  near(home.title.size, 96, 'one-inch homepage type');
  assert.match(home.title.font, /(?:^|,\s*)serif(?:\s*,|$)/i);
  assert.equal(home.article, null);
  assert.equal(home.canonical, 'https://grwtsk.com/');
  assert.ok(home.scrollWidth <= home.viewport + 1, 'homepage must fit horizontally');
  near(home.logo.width, 48, 'half-inch logo width');
  near(home.logo.height, 48, 'half-inch logo height');
  assert.ok(home.logo.right <= home.copyright.x, 'logo must be left of the copyright');
  assert.ok(home.logo.y >= home.footer.y && home.logo.bottom <= home.footer.bottom);
  near(home.footer.bottom, page.viewportSize().height, 'footer at bottom of viewport');

  const button = page.getByRole('button', { name: 'Site and letter information' });
  const tip = page.locator('#analytics-tip');
  const sprite = await button.evaluate(async element => {
    const css = getComputedStyle(element);
    const requests = performance.getEntriesByType('resource').filter(entry =>
      new URL(entry.name).pathname.startsWith('/assets/grwtsk-sprite-')
    );
    if (requests.length !== 1) throw new Error('Expected one logo request, observed ' + requests.length);
    const image = new Image();
    image.src = requests[0].name;
    await image.decode();
    return { width: image.naturalWidth, height: image.naturalHeight,
      fromButton: css.backgroundImage.includes(image.src),
      position: css.backgroundPositionX, size: css.backgroundSize };
  });
  assert.ok(sprite.fromButton, 'loaded file must be a background image candidate on the logo');
  assert.equal(sprite.height, 48 * config.density, 'sprite frame matches device pixel ratio');
  assert.equal(sprite.width, 2 * sprite.height);
  assert.equal(sprite.position, config.dark ? '100%' : '0%');
  assert.equal(sprite.size, '200% 100%');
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
    heading.scrollIntoView({ block: 'end' });
    window.scrollTo(0, document.documentElement.scrollHeight);
  });
  const scrolled = await inspect(page);
  near(scrolled.logo.y, home.logo.y, 'logo remains anchored while scrolling');
  near(scrolled.footer.y, home.footer.y, 'footer remains anchored while scrolling');
  assert.ok(scrolled.title.bottom <= scrolled.footer.y + 1, 'final line can scroll clear of the footer');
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
    if (articleFolder) {
      const path = '/articles/' + articleFolder.name + '/';
      assert.equal((await page.goto(origin + path, { waitUntil: 'load' })).status(), 200);
      await page.evaluate(() => document.fonts.ready);
      await verifyAnalytics(page);
      const permalink = await inspect(page);
      validateArticle(permalink, config.width <= 560, config.dark);
      assert.equal(permalink.canonical, 'https://grwtsk.com' + path);
      await page.screenshot({ path: join(output, config.name + '-article.png') });
      await page.emulateMedia({ media: 'print', colorScheme: 'light' });
      const print = await inspect(page);
      near(print.body.size, 11 * 96 / 72, 'print body font');
      near(print.main.top, 0, 'print top inset');
      assert.equal(print.back.display, 'none');
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log('Verified homepage and article layout: ' + config.name);
  }
} finally {
  if (browser) await browser.close();
  await close();
}

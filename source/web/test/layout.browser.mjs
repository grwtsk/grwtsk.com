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
        borderWidth: css.borderWidth
      };
    };
    return {
      viewport: document.documentElement.clientWidth,
      defaultSize: parseFloat(getComputedStyle(document.documentElement).fontSize),
      scrollWidth: document.documentElement.scrollWidth,
      title: capture('h1'), subtitle: capture('h2.home-subtitle'), meaning: capture('#meaning'), reflection: capture('#reflection'),
      comparison: capture('#comparison'), details: capture('main .reading-details'),
      footer: capture('footer'), logo: capture('.footer-logo'), footerLink: capture('footer > a'),
      titleCount: document.querySelectorAll('h1').length,
      canonical: document.querySelector('link[rel=canonical]')?.href
    };
  });
}
const sections = ['meaning', 'reflection', 'movement', 'body', 'understanding', 'comparison', 'sources'];
async function verifyHomepageReading(page, dark) {
  const main = page.getByRole('main');
  const details = main.locator('.reading-details');
  const traffic = details.locator('.traffic');
  assert.ok(await traffic.getByRole('term').isVisible());
  assert.equal(await traffic.getByRole('term').innerText(), 'Traffic');
  assert.ok(await traffic.getByRole('definition').isVisible());
  assert.equal(await traffic.locator('[data-traffic-summary]').innerText(),
    '21 successful homepage requests on December 1, 2026 (Pacific time).');
  assert.match(await traffic.getByRole('definition').innerText(), /including repeat and automated requests\./);
  for (const line of ['Tracking · Google Tag Manager (GTM-TMB9CVJW)', '© 2026 R.A. Jacob Martone']) {
    assert.ok(await details.getByText(line, { exact: true }).isVisible());
    assert.equal(await page.getByRole('contentinfo').getByText(line, { exact: true }).count(), 0);
  }
  const heading = main.getByRole('heading', { level: 1 });
  const original = 'A doctor tried to kill me. I bled so.';
  const symbolic = 'A doctor tried to put out my light. How it poured from me.';
  const visibleHeading = (await heading.innerText()).replace(/\s+/g, ' ').trim();
  assert.equal(visibleHeading, dark ? original : symbolic);
  assert.ok(await main.getByRole('heading', { level: 1, name: visibleHeading, exact: true }).isVisible());
  assert.equal(await heading.getAttribute('id'), 'primary-header');
  const sectionHeadings = main.locator('h2[tabindex="-1"][id]');
  assert.deepEqual(await sectionHeadings.evaluateAll(headings => headings.map(el => el.id)), sections);
  const contents = main.getByRole('navigation', { name: 'Contents' });
  assert.deepEqual(await contents.getByRole('link').evaluateAll(links => links.map(link => link.hash.slice(1))), sections);
  for (const id of ['speaking-analysis', 'typing-analysis', 'expressivity-analysis']) {
    const analysis = main.locator('h3#' + id);
    assert.ok(await analysis.locator('a[href="#primary-header"]').isVisible());
  }
  const accessible = await main.ariaSnapshot();
  if (!dark) {
    const violentWords = /\b(kill|bled)\b/i;
    assert.doesNotMatch(await main.innerText(), violentWords, 'visible light reading');
    assert.doesNotMatch(accessible, violentWords, 'light reading accessibility tree');
  }

  const meaning = main.getByRole('region', { name: 'What the heading means' });
  const prose = (await meaning.locator(':scope > p:visible').allInnerTexts()).join(' ');
  assert.match(prose, /I\. Bledsoe/);
  assert.match(prose, /gives up their own identity to him/);
  if (dark) {
    assert.match(prose, /“I bled so”/);
    assert.match(prose, /“I,” is both the speaker’s pronoun and the physician’s first initial/);
    assert.match(prose, /“bled so,” sound like his surname/);
  } else {
    assert.match(prose, /the light pours onto I\. Bledsoe/);
  }
  assert.match(await meaning.ariaSnapshot(), /I\. Bledsoe/);
  const interpretation = meaning.locator('details').filter({
    has: page.getByText('The name in the second sentence', { exact: true })
  });
  const summary = interpretation.locator('summary');
  assert.equal(await summary.innerText(), 'The name in the second sentence');
  if (await interpretation.getAttribute('open') === null) {
    await summary.click();
  }
  assert.ok(await interpretation.getByText(/The author intends this as an expression of reverence/).isVisible());
  const speech = main.getByRole('table', { name: 'Illustrative speech-feature count' });
  const typing = main.getByRole('table', { name: 'Four-finger US QWERTY keyboard model' });
  for (const [table, rows] of [
    [speech, [['Syllables', '14', '10'], ['Consonant clusters at a syllable’s start', '2', '2'],
      ['Changes in consonant place across syllables', '4', '2'], ['Total features counted', '20', '14'],
      ['Features per syllable', '1.43', '1.40']]],
    [typing, [['Finger travel in key widths', '93.3', '53.0'], ['Assumed repositioning pauses', '14', '10'],
      ['Rounded model points', '107', '63']]]
  ]) {
    assert.ok(await table.isVisible());
    for (const [name, light, direct] of rows) {
      const row = table.getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) });
      assert.deepEqual(await row.getByRole('cell').allTextContents(), [light, direct]);
    }
  }
}

async function verifyNavigation(page) {
  const skip = page.getByRole('navigation', { name: 'Skip links', exact: true });
  const main = page.getByRole('main');
  await page.keyboard.press('Tab');
  const skipMain = skip.locator('a[href="#main"]');
  assert.ok(await skipMain.evaluate(el => el === document.activeElement));
  const bounds = await skipMain.boundingBox();
  assert.ok(bounds && bounds.x >= 0 && bounds.y >= 0 && bounds.y < page.viewportSize().height);
  await page.keyboard.press('Enter');
  assert.ok(await main.evaluate(el => el === document.activeElement));

  await page.goto(origin + '/?skip=analysis');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  assert.ok(await skip.locator('a[href="#comparison"]').evaluate(el => el === document.activeElement));
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'comparison');
  await page.locator('main a[href="#primary-header"]:visible').first().press('Enter');
  const heading = main.getByRole('heading', { level: 1 });
  assert.ok(await heading.evaluate(el => el === document.activeElement));
  assert.equal(new URL(page.url()).hash, '#primary-header');

  const outward = page.locator('a[href^="https://"]');
  assert.ok(await outward.count() > 1);
  for (const link of await outward.all()) {
    assert.match(await link.textContent(), /\(external link, opens in a new window\)/i);
    assert.equal(await link.getAttribute('target'), '_blank');
    const rel = new Set((await link.getAttribute('rel')).split(/\s+/));
    assert.ok(rel.has('external') && rel.has('noopener') && rel.has('noreferrer'));
  }
  const repository = page.getByRole('contentinfo').getByRole('link', { name: /grwtsk\/math/i });
  const popupEvent = page.waitForEvent('popup');
  await repository.press('Enter');
  const popup = await popupEvent;
  await popup.waitForLoadState();
  assert.equal(popup.url(), await repository.getAttribute('href'));
  assert.ok(await popup.evaluate(() => window.opener === null));
  assert.equal(new URL(page.url()).hash, '#primary-header');
  await popup.close();
}
async function sampleLogo(page, spriteUrl, darkPage) {
  const screenshot = await page.locator('.footer-logo').screenshot({ scale: 'css' });
  return page.evaluate(async ({ png, spriteUrl, darkPage }) => {
    const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0));
    const painted = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const { width, height } = painted;
    const context = new OffscreenCanvas(width, height).getContext('2d');
    // Both rim samples are on the gradient's solid end stops. The crescent is opaque.
    const sample = () => [3, 10, 24, 45].map(x => context.getImageData(x, 24, 1, 1).data[0]);
    context.drawImage(painted, 0, 0);
    const actual = sample();
    painted.close();

    const palette = getComputedStyle(document.body);
    context.fillStyle = palette.backgroundColor;
    context.fillRect(0, 0, width, height);
    context.fillStyle = palette.color;
    context.globalAlpha = 0.13;
    context.fillRect(width / 2, 0, width / 2, height);
    context.globalAlpha = 1;
    const sprite = new Image();
    sprite.src = spriteUrl;
    await sprite.decode();
    // The left frame is the light logo and the right frame is the dark logo.
    context.drawImage(sprite, darkPage ? 0 : -width, 0, 2 * width, height);
    return { actual, expected: sample() };
  }, { png: screenshot.toString('base64'), spriteUrl, darkPage });
}
async function verifyLogoHalo(page, spriteUrl, darkPage, label) {
  // A touch on the settings launcher briefly paints the native tap highlight
  // over the sprite after the dialog closes. Compare its resting appearance.
  const until = Date.now() + 1_000;
  let samples;
  do {
    samples = await sampleLogo(page, spriteUrl, darkPage);
    if (samples.actual.every((value, i) => Math.abs(value - samples.expected[i]) <= 2)) break;
  } while (Date.now() < until);
  for (const [i, part] of ['left rim', 'opaque crescent', 'center', 'right rim'].entries()) {
    near(samples.actual[i], samples.expected[i], label + ' ' + part + ' with a 13% halo', 2);
  }
}
async function verifyEffortLayout(page, minSize) {
  const amounts = await page.getByRole('main').evaluate(main => {
    const canvas = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
    function luminance(colors) {
      canvas.fillStyle = '#fff';
      canvas.fillRect(0, 0, 1, 1);
      for (const color of colors) {
        canvas.fillStyle = color;
        canvas.fillRect(0, 0, 1, 1);
      }
      const channels = Array.from(canvas.getImageData(0, 0, 1, 1).data).map(byte => {
        const value = byte / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2];
    }
    const elements = main.querySelectorAll('h2, h3, p, summary, th, td, dt, dd');
    return Array.from(elements).filter(element => {
      const closed = element.closest('details:not([open])');
      return (!closed || element === closed.querySelector('summary')) && element.getBoundingClientRect().height > 0;
    }).map(element => {
      const box = element.getBoundingClientRect();
      const css = getComputedStyle(element);
      const backgrounds = [];
      for (let node = element; node; node = node.parentElement) {
        backgrounds.unshift(getComputedStyle(node).backgroundColor);
      }
      const paper = luminance(backgrounds);
      const ink = luminance([...backgrounds, css.color]);
      return {
        top: box.top, bottom: box.bottom, left: box.left, right: box.right,
        size: parseFloat(css.fontSize), contrast: (Math.max(paper, ink) + .05) / (Math.min(paper, ink) + .05)
      };
    });
  });
  const viewport = page.viewportSize().width;
  for (const amount of amounts) {
    assert.ok(amount.size >= minSize, 'score and explanation text must be at least ' + minSize + 'px');
    assert.ok(amount.contrast >= 4.5, 'score and explanation text contrast was ' + amount.contrast);
    assert.ok(amount.left >= -1 && amount.right <= viewport + 1, 'the analysis fits horizontally');
    assert.ok(amount.bottom > amount.top, 'analysis text has visible height');
  }
  assert.ok(await page.getByRole('main').evaluate(main => main.scrollWidth <= main.clientWidth + 1),
    'main content reflows without horizontal scrolling');
}
async function verifyAppearance(page, spriteUrl, dark, label) {
  const paper = await page.locator('body').evaluate(body => getComputedStyle(body).backgroundColor);
  const footer = await page.locator('footer').evaluate(el => ({
    paper: getComputedStyle(el).backgroundColor, shadow: getComputedStyle(el).boxShadow, print: matchMedia('print').matches
  }));
  assert.equal(footer.paper, paper, label + ' footer follows the page palette');
  assert.equal(paper, dark ? 'rgb(21, 21, 21)' : 'rgb(255, 255, 255)', label + ' page background');
  if (footer.print) {
    assert.equal(footer.shadow, 'none');
  } else {
    const settings = await page.getByRole('button', { name: 'Settings', exact: true }).boundingBox();
    const heading = await page.getByRole('heading', { level: 1 }).boundingBox();
    assert.ok(settings && heading, label + ' displays Settings and the primary heading');
    near(settings.x, heading.x, label + ' aligns Settings with the heading’s left edge');
    assert.ok(settings.y + settings.height <= heading.y, label + ' places Settings above the heading');
    assert.match(footer.shadow, / 48px 48px$/, 'half-inch shadow blur and spread');
    const shadowColor = footer.shadow.match(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+) \/ ([\d.]+)\)/);
    assert.ok(shadowColor, 'shadow retains its low-alpha sRGB color');
    near(Number(shadowColor[4]), .0087, 'shadow opacity', .000001);
    assert.ok(shadowColor.slice(1, 4).every(channel => dark ? Number(channel) > .7 : Number(channel) < .3),
      'shadow contrasts with the active color scheme');
  }
  await verifyEffortLayout(page, 16);
  if (!footer.print) await verifyLogoHalo(page, spriteUrl, dark, label);
}
async function verifyReadingSettings(page, spriteUrl, config) {
  const logo = page.getByRole('contentinfo').getByRole('button', { name: 'Reading settings', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Reading settings', exact: true });
  const wording = dialog.locator('#reading-choice');
  const done = dialog.getByRole('button', { name: 'Done', exact: true });
  const open = () => config.width <= 560 ? logo.tap() : logo.click();
  const verify = (dark, state) => verifyAppearance(page, spriteUrl, dark, config.name + ' ' + state);

  assert.ok(await dialog.isHidden());
  await verifyHomepageReading(page, true);
  await verify(true, 'recommended reading on first visit');
  await page.getByRole('main').evaluate(main => { main.scrollTop = 0; });
  await page.screenshot({ path: join(output, config.name + '-home.png') });

  await logo.press('Enter');
  assert.ok(await dialog.evaluate(el => el.matches(':modal')));
  assert.ok(await wording.evaluate(el => el === document.activeElement));
  assert.equal(await wording.inputValue(), 'system');
  await page.locator('h1').evaluate(heading => heading.focus());
  assert.ok(await dialog.evaluate(el => el.contains(document.activeElement)),
    'background content cannot take focus while the settings are modal');
  await wording.focus();
  await page.keyboard.press('Tab');
  assert.ok(await dialog.evaluate(el => el.contains(document.activeElement)));
  await page.keyboard.press('Escape');
  assert.ok(await dialog.isHidden());
  assert.ok(await logo.evaluate(el => el === document.activeElement), 'Escape restores focus to the logo');

  await open();
  await wording.selectOption('light');
  await dialog.locator('#text-size-choice').selectOption('large');
  await dialog.locator('#spacing-choice').selectOption('relaxed');
  await dialog.locator('#measure-choice').selectOption('narrow');
  await done.click();
  assert.ok(await dialog.isHidden());
  await verifyHomepageReading(page, false);
  await verify(false, 'light imagery and light colors');
  await page.emulateMedia({ colorScheme: 'dark' });
  await verify(false, 'explicit light reading on a dark device');
  await page.reload();

  await page.locator('#comparison').evaluate(heading => {
    heading.scrollIntoView({ block: 'start' });
    const main = heading.closest('main');
    main.scrollTop += heading.getBoundingClientRect().top - main.getBoundingClientRect().top + 4;
  });
  const comparisonTop = (await page.locator('#comparison').boundingBox()).y;
  await open();
  for (const [id, expected] of [['reading-choice', 'light'], ['text-size-choice', 'large'],
    ['spacing-choice', 'relaxed'], ['measure-choice', 'narrow']]) {
    assert.equal(await dialog.locator('#' + id).inputValue(), expected);
  }
  await dialog.locator('#text-size-choice').selectOption('extra-large');
  await dialog.locator('#measure-choice').selectOption('wide');
  await done.press('Enter');
  near((await page.locator('#comparison').boundingBox()).y, comparisonTop, 'reading position after reflow', 2);
  await verifyEffortLayout(page, 16);

  await logo.press('Space');
  await wording.selectOption('dark');
  await dialog.locator('#text-size-choice').selectOption('standard');
  await dialog.locator('#measure-choice').selectOption('standard');
  await dialog.locator('#spacing-choice').selectOption('standard');
  await done.press('Enter');
  assert.ok(await logo.evaluate(el => el === document.activeElement), 'Done restores focus to the logo');
  await page.emulateMedia({ colorScheme: 'light' });
  await verifyHomepageReading(page, true);
  await verify(true, 'direct testimony and dark colors on a light device');
  await page.emulateMedia({ media: 'print' });
  await verifyHomepageReading(page, true);
  assert.ok(await dialog.isHidden());
  await verify(false, 'print palette');
  await page.emulateMedia({ media: 'screen' });

  await open();
  await wording.selectOption('system');
  await done.click();
  await page.reload();
  await verifyHomepageReading(page, true);
  await verify(true, 'return to recommended reading on a light device');
  await open();
  assert.equal(await wording.inputValue(), 'system');
  await wording.selectOption('light');
  await done.click();
  await page.emulateMedia({ media: 'print' });
  await verifyHomepageReading(page, false);
  await page.emulateMedia({ media: 'screen', colorScheme: config.dark ? 'dark' : 'light' });
}

async function verifyHeadingControls(page, withScript) {
  const subtitle = page.locator('.home-subtitle');
  const settings = page.getByRole('main').getByRole('button', { name: 'Settings', exact: true });
  const headingLink = subtitle.getByRole('link', { name: 'primary heading', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Reading settings', exact: true });
  const heading = page.locator('#primary-header');
  // A fresh session starts in Automatic, which currently displays direct testimony.
  for (const [phrase, next] of [['direct testimony about violence', 'light'], ['light imagery', 'dark']]) {
    const toggle = subtitle.getByRole('link', { name: new RegExp(phrase + '.*switch to.*' + next, 'i') });
    assert.equal(await subtitle.getByRole('link').count(), 2, 'one heading link and one reading link');
    assert.equal(await toggle.locator('strong').innerText(), phrase);
    assert.equal(await toggle.getAttribute('href'), '/?reading=' + next + '#primary-header');
    assert.equal((await subtitle.innerText()).replace(/\s+/g, ' ').trim(),
      'The primary heading uses ' + phrase + '.');
    await settings.press('Enter');
    assert.ok(await dialog.evaluate(el => el.matches(':modal')));
    await dialog.getByRole('button', { name: 'Done', exact: true }).press('Enter');
    assert.ok(await dialog.isHidden());
    assert.ok(await settings.evaluate(el => el === document.activeElement), 'Done returns focus to Settings');
    await page.keyboard.press('Tab');
    assert.ok(await headingLink.evaluate(el => el === document.activeElement), 'Tab from Settings reaches the heading link');
    await page.keyboard.press('Tab');
    assert.ok(await toggle.evaluate(el => el === document.activeElement), 'Tab from the heading link reaches the imagery toggle');
    await toggle.press('Enter');
    await heading.locator('.' + next + '-copy').waitFor({ state: 'visible' });
    await page.locator('#primary-header:focus').waitFor();
    const settingsBox = await settings.boundingBox();
    const mainBox = await page.getByRole('main').boundingBox();
    assert.ok(settingsBox.y >= mainBox.y && settingsBox.y + settingsBox.height <= mainBox.y + mainBox.height,
      'the primary heading anchor keeps Settings in view');
    assert.equal(await page.locator('body').evaluate(el => getComputedStyle(el).backgroundColor),
      next === 'light' ? 'rgb(255, 255, 255)' : 'rgb(21, 21, 21)');
    const url = new URL(page.url());
    assert.equal(url.hash, '#primary-header');
    assert.equal(url.searchParams.get('reading'), withScript ? null : next);
    assert.equal(await page.locator('#reading-choice').inputValue(), next);
    if (withScript) {
      await page.reload();
      assert.equal(await page.locator('#reading-choice').inputValue(), next, 'the reading persists');
      assert.ok(await heading.locator('.' + next + '-copy').isVisible());
    }
  }
}

async function verifySavedReadingMigration(browser) {
  const page = await browser.newPage();
  await page.route('https://**/*', route => route.abort());
  await page.goto(origin);
  const logo = page.getByRole('button', { name: 'Reading settings', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Reading settings', exact: true });
  const wording = dialog.locator('#reading-choice');
  for (const [oldSettings, expected] of [
    [{ 'grwtsk-reading': 'light', 'grwtsk-theme': 'dark' }, 'light'],
    [{ 'grwtsk-theme': 'light' }, 'light'],
    [{ 'grwtsk-mode': 'system', 'grwtsk-reading': 'light' }, 'system']
  ]) {
    await page.evaluate(settings => {
      localStorage.clear();
      for (const [key, value] of Object.entries(settings)) localStorage.setItem(key, value);
    }, oldSettings);
    await page.reload();
    await logo.click();
    assert.equal(await wording.inputValue(), expected);
    await dialog.getByRole('button', { name: 'Done' }).click();
    const light = expected === 'light';
    assert.equal(await page.locator('body').evaluate(el => getComputedStyle(el).backgroundColor),
      light ? 'rgb(255, 255, 255)' : 'rgb(21, 21, 21)');
    assert.ok(await page.locator(light ? 'h1 .light-copy' : 'h1 .dark-copy').isVisible());
  }
  await page.close();
}

async function validateHomepage(page, home, config) {
  assert.equal(home.titleCount, 1);
  near(home.title.size, 96, 'one-inch homepage type');
  assert.match(home.title.font, /(?:^|,\s*)serif(?:\s*,|$)/i);
  near(home.subtitle.size, home.defaultSize, 'disclaimer uses the browser default font size');
  assert.match(home.subtitle.font, /(?:^|,\s*)serif(?:\s*,|$)/i);
  assert.ok(home.subtitle.y >= home.title.bottom, 'the disclaimer follows the statement');
  assert.ok(home.meaning.y >= home.subtitle.bottom, 'meaning follows the statement and disclaimer');
  assert.ok(home.reflection.y >= home.meaning.bottom, 'reflection follows the literary reading');
  assert.ok(home.comparison.y >= home.reflection.bottom, 'comparison follows the reflection');
  assert.ok(home.details.y >= home.comparison.bottom, 'tracking and copyright follow the essay');
  assert.equal(home.canonical, 'https://grwtsk.com/');
  assert.ok(home.scrollWidth <= home.viewport + 1, 'homepage must fit horizontally');
  near(home.logo.width, 48, 'half-inch logo width');
  near(home.logo.height, 48, 'half-inch logo height');
  assert.ok(home.logo.right <= home.footerLink.x, 'the logo sits to the left of the repository link');
  assert.ok(home.logo.y >= home.footer.y && home.logo.bottom <= home.footer.bottom);
  near(home.logo.y + home.logo.height / 2, home.footer.y + home.footer.height / 2,
    'logo centered within the footer', 1);
  near(home.footer.x, 0, 'left edge of footer');
  near(home.footer.right, home.viewport, 'right edge of footer');
  assert.equal(home.footer.borderWidth, '0px', 'footer has no border');
  const gutter = config.width <= 560 ? 20 : 24;
  near(home.logo.x, gutter + 8, '48px logo centered in its 64px slot');
  assert.ok(home.viewport - home.footerLink.right >= gutter - 1, 'repository link fits inside the footer');
  near(home.footer.bottom, page.viewportSize().height, 'footer at bottom of viewport');

  const button = page.locator('.footer-logo');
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
  assert.equal(sprite.position, '0%', 'the light logo frame contrasts with the recommended dark reading');
  assert.equal(sprite.verticalPosition, '50%');
  assert.equal(sprite.size, '200%');
  await verifyReadingSettings(page, sprite.url, config);
  await button.focus();
  assert.equal(await page.getByRole('tooltip', { includeHidden: true }).count(), 0);
  await page.keyboard.press('Tab');
  assert.ok(await page.locator('footer > a').evaluate(el => el === document.activeElement),
    'Tab moves directly from the logo to the repository link');

  await page.getByRole('main').evaluate(main => { main.scrollTop = main.scrollHeight; });
  const scrolled = await inspect(page);
  near(scrolled.logo.y, home.logo.y, 'logo remains anchored while scrolling');
  near(scrolled.footer.y, home.footer.y, 'footer remains anchored while scrolling');
  assert.ok(scrolled.details.y < home.details.y, 'the traffic report scrolls with the page');
  assert.ok(scrolled.details.y >= 0 && scrolled.details.bottom <= scrolled.footer.y + 1,
    'traffic, tracking and copyright are readable above the footer at the end of the page');
  await page.screenshot({ path: join(output, config.name + '-traffic.png') });

}

try {
  browser = await chromium.launch({ headless: true });
  const scriptless = await browser.newPage({ javaScriptEnabled: false });
  await scriptless.context().route('https://**/*', route => route.fulfill({ contentType: 'text/html', body: '' }));
  await scriptless.goto(origin);
  await verifyNavigation(scriptless);
  for (const colorScheme of ['light', 'dark']) {
    await scriptless.emulateMedia({ colorScheme });
    await scriptless.goto(origin + '/');
    await verifyHomepageReading(scriptless, true);
    assert.equal(await scriptless.locator('body').evaluate(el => getComputedStyle(el).backgroundColor),
      'rgb(21, 21, 21)', 'the recommended reading and palette work without JavaScript');
  }
  await verifyHeadingControls(scriptless, false);
  await scriptless.getByRole('button', { name: 'Reading settings', exact: true }).press('Enter');
  const dialog = scriptless.getByRole('dialog', { name: 'Reading settings', exact: true });
  assert.ok(await dialog.evaluate(el => el.matches(':modal')));
  await dialog.locator('#reading-choice').selectOption('light');
  await dialog.getByRole('button', { name: 'Done' }).click();
  assert.ok(await dialog.isHidden());
  await verifyHomepageReading(scriptless, false);
  assert.equal(await scriptless.locator('body').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)');
  await scriptless.emulateMedia({ media: 'print', colorScheme: 'dark' });
  await verifyHomepageReading(scriptless, false);
  await scriptless.close();
  await verifySavedReadingMigration(browser);
  const openPage = await browser.newPage();
  await openPage.route('https://**/*', route => route.abort());
  await openPage.goto(origin);
  await verifyHeadingControls(openPage, true);
  await openPage.goto(origin + '/?reading=light#primary-header');
  assert.ok(await openPage.locator('#primary-header .light-copy').isVisible(),
    'opening a reading link directly takes precedence over the saved dark reading');
  assert.equal(await openPage.locator('#reading-choice').inputValue(), 'light');
  await openPage.clock.install();
  await openPage.goto(origin);
  const summary = openPage.locator('[data-traffic-summary]');
  assert.equal(await summary.locator('time').getAttribute('datetime'), sampleTraffic.date);
  await openPage.route('**/traffic.json', route => route.fulfill({ json: { date: '2026-12-02', count: 1 } }));
  await openPage.clock.fastForward('15:01');
  await summary.getByText('December 2, 2026').waitFor();
  assert.equal(await summary.innerText(), '1 successful homepage request on December 2, 2026 (Pacific time).');
  await openPage.close();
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
    await validateHomepage(page, home, config);
    if (config.width === 320) {
      const session = await page.context().newCDPSession(page);
      await session.send('Page.setFontSizes', { fontSizes: { standard: home.defaultSize * 2 } });
      await page.reload();
      near((await inspect(page)).defaultSize, home.defaultSize * 2, '200% browser default text size');
      await page.locator('main details').evaluateAll(disclosures => {
        for (const detail of disclosures) detail.open = true;
      });
      await verifyEffortLayout(page, 32);
      assert.doesNotMatch(await page.getByRole('main').ariaSnapshot(), /\b(kill|bled)\b/i,
        'even fully expanded, the light reading uses the literary imagery');
      await page.locator('main .traffic').evaluate(el => el.scrollIntoView({ block: 'start' }));
      const traffic = await page.locator('main .traffic').boundingBox();
      assert.ok(traffic.y >= -1 && traffic.y < home.footer.y, 'the start of the traffic note is reachable at double text size');
      await page.getByRole('main').evaluate(main => { main.scrollTop = main.scrollHeight; });
      const enlarged = await inspect(page);
      assert.ok(enlarged.details.bottom > 0 && enlarged.details.bottom <= enlarged.footer.y + 1,
        'the end of the notices is reachable above the footer at double text size');
      await session.detach();
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log('Verified homepage layout: ' + config.name);
  }
} finally {
  if (browser) await browser.close();
  await close();
}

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
      title: capture('h1'), subtitle: capture('main .home-subtitle'), rating: capture('main .speech-rating'),
      typing: capture('main .typing-rating'), expressivity: capture('main .expressivity-rating'),
      remembrance: capture('main .remembrance'), details: capture('main .reading-details'),
      footer: capture('footer'), logo: capture('.footer-logo'), footerLink: capture('footer > a'),
      titleCount: document.querySelectorAll('h1').length,
      canonical: document.querySelector('link[rel=canonical]')?.href
    };
  });
}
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
  const mode = dark ? 'dark' : 'light';
  const otherMode = dark ? 'light' : 'dark';
  const original = 'A doctor tried to kill me. I bled so.';
  const violentWords = /\b(kill|bled)\b/i;
  const visibleHeading = (await heading.innerText()).replace(/\s+/g, ' ').trim();
  const accessible = await main.ariaSnapshot();
  const subtitle = main.locator('h2.home-subtitle');
  assert.ok(await subtitle.locator('.theme-word span:visible').evaluate(el => Number(getComputedStyle(el).fontWeight) >= 700),
    'the clickable light or dark word is bold');
  const reason = await page.evaluate(() => {
    if (matchMedia('print').matches) return 'the print edition uses the light reading';
    if (document.documentElement.hasAttribute('data-theme')) return 'you selected this reading';
    return 'this reading has the higher combined score';
  });
  const notice = (await subtitle.innerText()).replace(/\s+/g, ' ').trim();
  assert.equal(notice, 'As ' + reason + ', the primary heading contains ' + mode + ' imagery throughout.');
  assert.ok(await main.getByRole('heading', { level: 2, name: notice, exact: true }).isVisible());
  assert.ok(await subtitle.getByRole('button', { name: mode, exact: true }).isVisible());
  assert.ok(await subtitle.getByRole('link', { name: /primary heading/i }).isVisible());
  assert.match(accessible, /imagery throughout\./);
  const remembrance = main.locator('section.remembrance');
  assert.ok(await remembrance.getByRole('heading', { level: 2 }).isVisible());
  assert.match(await remembrance.innerText(), /memento mori/i);
  assert.ok(await remembrance.locator('.' + mode + '-copy').isVisible());
  assert.ok(await remembrance.locator('.' + otherMode + '-copy').isHidden());

  const combined = main.locator('.combined-score');
  const combinedText = await combined.innerText();
  for (const part of ['each contribute one-third', '62.8% for dark mode', '37.2% for light mode']) {
    assert.ok(combinedText.includes(part) && accessible.includes(part), 'combined explanation includes ' + part);
  }

  const summaries = [
    ['a speaking effort', 20, 14, 'Lower is better.'],
    ['a typing effort', 107, 63, 'Lower is better.'],
    ['an expressivity score', '−0.5', '+1', 'A greater distance from zero earns a larger share.']
  ];
  const comparisons = summaries.map(([metric, lightValue, darkValue, direction]) => {
    const current = dark ? darkValue : lightValue;
    const opposite = dark ? lightValue : darkValue;
    return 'The primary heading has ' + metric + ' of ' + current + ' compared with ' + opposite +
      ' in ' + otherMode + ' mode. ' + direction;
  });
  const headings = main.getByRole('heading', { level: 3 });
  assert.deepEqual((await headings.allInnerTexts()).map(s => s.replace(/\s+/g, ' ').trim()), comparisons);
  for (const name of comparisons) {
    assert.ok(await main.getByRole('heading', { level: 3, name, exact: true }).isVisible());
  }
  const speaking = main.locator('.speech-rating .effort-explanation');
  const typing = main.locator('.typing-rating .effort-explanation');
  assert.ok(await speaking.isVisible() && await typing.isVisible(), 'both explanations are always present');
  const speechMethod = await speaking.innerText();
  const typingMethod = await typing.innerText();
  const expressivity = main.locator('.expressivity-rating');
  const interpretation = expressivity.locator('.effort-explanation');
  const visibleReading = await interpretation.innerText();
  const accessibleReading = await interpretation.ariaSnapshot();
  for (const reading of [visibleReading, accessibleReading]) {
    assert.match(reading, /zero/i);
    assert.match(reading, /absolute/i);
    if (dark) {
      assert.match(reading, /I bled so/i);
      assert.match(reading, /doctor/i);
      assert.match(reading, /name/i);
      assert.match(reading, /reverence/i);
      assert.doesNotMatch(reading, /my light/i);
    } else {
      assert.match(reading, /my light/i);
      assert.match(reading, /from me/i);
      assert.match(reading, /instruction/i);
      assert.doesNotMatch(reading, violentWords);
    }
  }
  const polygon = expressivity.locator('svg.love-polygon');
  assert.ok(await expressivity.getByRole('img', { name: /forms of love around a zero center/i }).isVisible());
  const activeForm = dark ? 'agape' : 'philautia';
  const activeSpoke = polygon.locator('line.love-spoke[data-form="' + activeForm + '" i]');
  const [tip, marker] = await Promise.all([
    activeSpoke.evaluate(el => [el.x2.baseVal.value, el.y2.baseVal.value]),
    polygon.locator('circle.love-marker:visible').evaluate(el => [el.cx.baseVal.value, el.cy.baseVal.value])
  ]);
  assert.equal(await polygon.locator('line.love-spoke').count(), 5);
  near(Math.hypot(...tip), 100, mode + ' full radius');
  const radius = dark ? 1 : 0.5;
  near(marker[0], tip[0] * radius, mode + ' marker x');
  near(marker[1], tip[1] * radius, mode + ' marker y');
  const weights = expressivity.getByRole('table');
  assert.ok(await weights.isVisible());
  assert.equal(await weights.getByRole('rowheader').count(), 5);
  const speechRatio = (dark ? '1.40' : '1.43') + ' points per syllable';
  const syllables = dark ? 10 : 14;
  const placementChanges = dark ? 2 : 4;
  const travel = (dark ? '53.0' : '93.3') + ' key-widths of finger travel';
  const pauses = syllables + ' repositioning pauses';
  assert.ok(speechMethod.includes(speechRatio) && speechMethod.includes(syllables + ' syllables'));
  assert.match(speechMethod, /2 (?:consonant )?clusters/);
  assert.ok(speechMethod.includes(placementChanges + ' changes in consonant placement'));
  assert.ok(typingMethod.includes(travel) && typingMethod.includes(pauses));
  assert.match(typingMethod, /QWERTY/i);
  assert.match(typingMethod, /index/i);
  assert.match(typingMethod, /middle/i);
  for (const phrase of [speechRatio, travel, pauses]) {
    assert.ok(accessible.includes(phrase), 'screen readers have immediate access to ' + phrase);
  }
  const inactivePauses = (dark ? 14 : 10) + ' repositioning pauses';
  assert.ok(!typingMethod.includes(inactivePauses) && !accessible.includes(inactivePauses));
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
  assert.ok(await skip.getByRole('link', { name: 'Skip to analysis' }).evaluate(el => el === document.activeElement));
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'speaking-analysis');
  await page.keyboard.press('Tab');
  assert.equal(await page.locator(':focus').getAttribute('href'), '#primary-header');
  await page.keyboard.press('Enter');
  const heading = main.getByRole('heading', { level: 1 });
  assert.ok(await heading.evaluate(el => el === document.activeElement));
  assert.equal(new URL(page.url()).hash, '#primary-header');

  const outward = page.locator('a[rel~="external"]');
  const marked = page.getByRole('link', { name: /\(external link, opens in a new window\)/i });
  assert.equal(await marked.count(), await outward.count(), 'each external link announces the new window');
  for (const link of await outward.all()) assert.match(await link.innerText(), /\(external link, opens in a new window\)/i);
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
async function verifyLogoHalo(page, spriteUrl, darkPage, label) {
  const screenshot = await page.locator('.footer-logo').screenshot({ scale: 'css' });
  const samples = await page.evaluate(async ({ png, spriteUrl, darkPage }) => {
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
    const elements = main.querySelectorAll(
      '.home-subtitle, .combined-score, .effort-summary, .effort-explanation p, .expressivity-rating th,' +
      ' .expressivity-rating td, .remembrance h2, .remembrance p, .traffic dt, .traffic dd, .reading-details p'
    );
    return Array.from(elements, element => {
      const box = element.getBoundingClientRect();
      const css = getComputedStyle(element);
      const backgrounds = [];
      for (let node = element; node; node = node.parentElement) {
        backgrounds.unshift(getComputedStyle(node).backgroundColor);
      }
      const paper = luminance(backgrounds);
      const ink = luminance([...backgrounds, css.color]);
      return {
        top: box.top, bottom: box.bottom, left: box.left, right: box.right, tableCell: element.matches('th, td'),
        size: parseFloat(css.fontSize), contrast: (Math.max(paper, ink) + .05) / (Math.min(paper, ink) + .05)
      };
    });
  });
  const viewport = page.viewportSize().width;
  let previousBottom = -Infinity;
  for (const amount of amounts) {
    assert.ok(amount.size >= minSize, 'score and explanation text must be at least ' + minSize + 'px');
    assert.ok(amount.contrast >= 4.5, 'score and explanation text contrast was ' + amount.contrast);
    assert.ok(amount.left >= -1 && amount.right <= viewport + 1, 'the analysis fits horizontally');
    assert.ok(amount.bottom > amount.top, 'analysis text has visible height');
    if (!amount.tableCell) {
      assert.ok(amount.top >= previousBottom - 1, 'analysis paragraphs follow reading order without overlap');
      previousBottom = amount.bottom;
    }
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
    assert.match(footer.shadow, / 48px 48px$/, 'half-inch shadow blur and spread');
    const shadowColor = footer.shadow.match(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+) \/ ([\d.]+)\)/);
    assert.ok(shadowColor, 'shadow retains its low-alpha sRGB color');
    near(Number(shadowColor[4]), .0087, 'shadow opacity', .000001);
    assert.ok(shadowColor.slice(1, 4).every(channel => dark ? Number(channel) > .7 : Number(channel) < .3),
      'shadow contrasts with the active color scheme');
  }
  await verifyHomepageReading(page, dark);
  await verifyEffortLayout(page, 16);
  await verifyLogoHalo(page, spriteUrl, dark, label);
}
async function verifyThemeCycle(page, spriteUrl, config) {
  const word = page.locator('.home-subtitle').getByRole('button');
  const logo = page.locator('.footer-logo');
  const verify = (dark, state) => verifyAppearance(page, spriteUrl, dark, config.name + ' ' + state);
  const activate = control => config.width <= 560 ? control.tap() : control.click();
  assert.equal(await word.count(), 1, 'the theme word is a button in the disclaimer');
  await verify(true, 'higher-scoring default on first visit');
  assert.match(await word.getAttribute('aria-description'), /dark appearance.*system default/i);
  if (config.dark) await page.screenshot({ path: join(output, config.name + '-home.png') });
  await page.emulateMedia({ colorScheme: 'dark' });
  await activate(word);
  await verify(false, 'explicit light on dark system');
  if (!config.dark) await page.screenshot({ path: join(output, config.name + '-home.png') });
  await page.reload();
  await verify(false, 'saved light on dark system');

  await page.emulateMedia({ colorScheme: 'light' });
  await activate(logo);
  assert.equal(await page.getByRole('tooltip', { includeHidden: true }).count(), 0);
  assert.doesNotMatch(await logo.getAttribute('aria-label'), /traffic|analytics/i);
  await verifyHomepageReading(page, true);
  await page.reload();
  await verify(true, 'saved dark on light system');
  await page.emulateMedia({ media: 'print', colorScheme: 'dark' });
  await verify(false, 'printed light edition under explicit dark');
  await page.emulateMedia({ media: 'screen', colorScheme: 'light' });
  await verify(true, 'saved dark after print');

  await word.press('Space');
  await verify(true, 'back to the higher combined score on light system');
  assert.match(await word.getAttribute('aria-description'), /dark appearance.*system default/i);
  await page.emulateMedia({ colorScheme: 'dark' });
  await verify(true, 'higher combined score after OS appearance changes');
  // Reverse which control advances each step so both controls exercise all three choices.
  await logo.press('Enter');
  await verifyHomepageReading(page, false);
  await activate(word);
  await page.emulateMedia({ colorScheme: 'light' });
  await verifyHomepageReading(page, true);
  await logo.press('Space');
  await verifyHomepageReading(page, true);
  assert.match(await logo.getAttribute('aria-label'), /dark appearance.*system default/i);
  await page.reload();
  await page.emulateMedia({ colorScheme: config.dark ? 'dark' : 'light' });
  await verify(true, 'higher-scoring default after reload');
}
async function validateHomepage(page, home, config) {
  assert.equal(home.titleCount, 1);
  near(home.title.size, 96, 'one-inch homepage type');
  assert.match(home.title.font, /(?:^|,\s*)serif(?:\s*,|$)/i);
  assert.ok(home.subtitle, 'the disclaimer appears in the main content');
  assert.ok(home.rating, 'the reading effort rating appears in the main content');
  assert.match(home.subtitle.font, /(?:^|,\s*)serif(?:\s*,|$)/i);
  near(home.subtitle.size, home.defaultSize, 'subtitle uses the browser default font size');
  assert.ok(home.subtitle.y >= home.title.bottom - .15, 'the mode follows the statement');
  assert.ok(home.rating.y >= home.subtitle.bottom - .15, 'the reading effort follows the mode');
  assert.ok(home.typing.y >= home.rating.bottom - .15, 'typing effort follows speaking effort');
  assert.ok(home.expressivity.y >= home.typing.bottom - .15, 'expressivity follows typing effort');
  assert.ok(home.remembrance.y >= home.expressivity.bottom - .15, 'the reflection follows the analysis');
  assert.ok(home.details.y >= home.remembrance.bottom - .15, 'tracking and copyright follow the reflection');
  assert.equal(home.canonical, 'https://grwtsk.com/');
  assert.ok(home.scrollWidth <= home.viewport + 1, 'homepage must fit horizontally');
  near(home.logo.width, 48, 'half-inch logo width');
  near(home.logo.height, 48, 'half-inch logo height');
  assert.ok(home.logo.right <= home.footerLink.x, 'the logo sits to the left of the repository link');
  assert.ok(home.logo.y >= home.footer.y && home.logo.bottom <= home.footer.bottom);
  near(home.logo.y + home.logo.height / 2, home.footerLink.y + home.footerLink.height / 2,
    'logo centered with the repository link', 1);
  near(home.footer.x, 0, 'left edge of footer');
  near(home.footer.right, home.viewport, 'right edge of footer');
  assert.equal(home.footer.borderWidth, '0px', 'footer has no border');
  const gutter = config.width <= 560 ? 20 : 24;
  near(home.logo.x, gutter + 8, '48px logo centered in its 64px slot');
  near(home.viewport - home.footerLink.right, gutter, 'right gutter of the repository link');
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
  assert.equal(sprite.position, '0%', 'light logo contrasts with the default dark edition');
  assert.equal(sprite.verticalPosition, '50%');
  assert.equal(sprite.size, '200%');
  await verifyThemeCycle(page, sprite.url, config);
  await button.focus();
  assert.equal(await page.getByRole('tooltip', { includeHidden: true }).count(), 0);
  await page.keyboard.press('Tab');
  assert.ok(await page.getByRole('link', { name: 'grwtsk/math' }).evaluate(el => el === document.activeElement),
    'the keyboard can move directly from the logo to the repository link');

  await page.getByRole('main').evaluate(main => { main.scrollTop = main.scrollHeight; });
  const scrolled = await inspect(page);
  near(scrolled.logo.y, home.logo.y, 'logo remains anchored while scrolling');
  near(scrolled.footer.y, home.footer.y, 'footer remains anchored while scrolling');
  assert.ok(scrolled.details.y < home.details.y, 'the traffic report scrolls with the page');
  assert.ok(scrolled.details.y >= 0 && scrolled.details.bottom <= scrolled.footer.y + 1,
    'traffic, tracking and copyright are readable above the footer at the end of the page');
  await page.screenshot({ path: join(output, config.name + '-traffic.png') });
  await page.locator('.home-subtitle').scrollIntoViewIfNeeded();
  const disclaimer = await page.locator('.home-subtitle').boundingBox();
  assert.ok(disclaimer.y >= -1 && disclaimer.y + disclaimer.height <= home.footer.y + 1,
    'the mode remains reachable between the statement and effort');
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
      'rgb(21, 21, 21)', 'the higher-scoring palette renders without JavaScript');
  }
  await scriptless.close();
  const openPage = await browser.newPage();
  await openPage.route('https://**/*', route => route.abort());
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
      await verifyEffortLayout(page, 32);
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

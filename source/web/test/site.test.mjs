import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { parse } from 'parse5';
import { createStaticServer } from '../server.mjs';

const source = fileURLToPath(new URL('../../', import.meta.url));
const parser = join(source, 'parser/build/markdown-parser');
const generator = join(source, 'generator/target/release/site-generator');
const dist = fileURLToPath(new URL('../dist/', import.meta.url));

// Check the HTML5 tree rather than serialized entity spelling or whitespace.
function select(node, predicate) {
  return [...(predicate(node) ? [node] : []), ...(node.childNodes ?? []).flatMap(child => select(child, predicate))];
}
const attr = (node, name) => node.attrs?.find(a => a.name === name)?.value;
const text = node => node.nodeName === '#text' ? node.value : (node.childNodes ?? []).map(text).join('');
const elements = (node, tag) => select(node, x => x.tagName === tag);
const hrefs = node => elements(node, 'a').map(a => attr(a, 'href'));
function analyticsScripts(node) {
  const scripts = elements(node, 'script');
  const homepage = attr(elements(node, 'body')[0], 'class') === 'homepage';
  assert.equal(scripts.length, homepage ? 4 : 3);
  const appearance = homepage ? scripts.shift() : undefined;
  if (homepage) {
    assert.equal(attr(appearance, 'src'), undefined);
    assert.equal(elements(elements(node, 'head')[0], 'script')[0], appearance);
  }
  const [bootstrap, loader, structured] = scripts;
  assert.equal(attr(bootstrap, 'src'), undefined);
  assert.equal(text(bootstrap).trim(), "window.dataLayer = window.dataLayer || [];\n    function gtag(){dataLayer.push(arguments);}\n    gtag('js', new Date());");
  assert.equal(attr(loader, 'src'), 'https://www.googletagmanager.com/gtm.js?id=GTM-TMB9CVJW');
  assert.notEqual(attr(loader, 'async'), undefined);
  assert.equal(attr(loader, 'referrerpolicy'), 'no-referrer');
  assert.equal(text(loader).trim(), '');
  assert.equal(attr(structured, 'type'), 'application/ld+json');
  assert.equal(attr(structured, 'src'), undefined);
  return { bootstrap, structured, appearance };
}
function articleSchema(node) {
  const { structured } = analyticsScripts(node);
  const data = JSON.parse(text(structured));
  assert.equal(data['@context'], 'https://schema.org');
  return data['@graph'].find(entry => entry['@type'] === 'Article');
}

function fixture(root, slug, writtenAt, options = {}) {
  const dir = join(root, slug);
  mkdirSync(join(dir, 'in'), { recursive: true });
  mkdirSync(join(dir, 'out'), { recursive: true });
  writeFileSync(join(dir, 'article.md'), [
    '---', 'title: ' + JSON.stringify(options.title ?? slug), 'slug: ' + slug,
    'description: "A test article"', 'author: Test Author', 'language: en',
    'written_at: ' + JSON.stringify(writtenAt), 'category: Correspondence', 'tags: [test]',
    '---', '', options.body ?? '## Section\n\nFull **article** text.\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n'
  ].join('\n'));
  writeFileSync(join(dir, 'status.md'), options.status ?? '---\nstatus: written\nsends: []\n---\n');
  if (options.response) {
    writeFileSync(join(dir, 'in/agency.md'), '---\ntitle: Agency response\nfrom: Agency\nreceived_at: "2026-11-25T10:00:00Z"\npublic_record: https://example.org/record\n---\n\nResponse.\n');
  }
  return dir;
}
function run(data, out) { return spawnSync(generator, [parser, data, out], { encoding: 'utf8' }); }
function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), 'correspondence-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function checkHomepage(doc, expectedTraffic = 'The daily count is available on the live site.') {
  const main = elements(doc, 'main')[0];
  assert.equal(attr(main, 'id'), 'main');
  assert.equal(attr(main, 'tabindex'), '-1');
  const heading = elements(main, 'h1');
  assert.equal(heading.length, 1);
  assert.equal(attr(heading[0], 'id'), 'primary-header');
  assert.equal(attr(heading[0], 'tabindex'), '-1');
  const dark = elements(heading[0], 'span').find(el => attr(el, 'class') === 'dark-copy');
  const light = elements(heading[0], 'span').find(el => attr(el, 'class') === 'light-copy');
  assert.equal(text(dark).trim(), 'A doctor tried to kill me. I bled so.');
  assert.equal(text(light).trim(), 'A doctor tried to put out my light. How it poured from me.');
  const subtitle = elements(main, 'h2').find(el => attr(el, 'class') === 'home-subtitle');
  assert.ok(subtitle);
  const [headingLink, ...readingLinks] = elements(subtitle, 'a');
  assert.equal(attr(headingLink, 'href'), '#primary-header');
  assert.equal(text(headingLink), 'primary heading');
  assert.deepEqual(readingLinks.map(link => [
    text(elements(link, 'strong')[0]), attr(link, 'href')
  ]), [
    ['light imagery', '/?reading=dark#primary-header'],
    ['direct testimony about violence', '/?reading=light#primary-header']
  ]);
  const links = elements(doc, 'a');
  assert.deepEqual(links.slice(0, 2).map(el => attr(el, 'href')), ['#main', '#comparison']);
  for (const link of links) {
    const href = attr(link, 'href');
    const destination = new URL(href, 'https://grwtsk.com/');
    if (destination.origin === 'https://grwtsk.com') {
      assert.equal(destination.pathname, '/');
      assert.equal(select(doc, el => attr(el, 'id') === destination.hash.slice(1)).length, 1, href + ' has one destination');
      assert.equal(attr(link, 'target') ?? '_self', '_self');
    } else {
      assert.match(href, /^https:\/\//);
      assert.equal(attr(link, 'target'), '_blank');
      const rel = new Set(attr(link, 'rel')?.split(/\s+/));
      for (const token of ['external', 'noopener', 'noreferrer']) assert.ok(rel.has(token), href + ' declares ' + token);
      assert.match(text(link), /\(external link, opens in a new window\)/i);
    }
  }
  const sections = elements(main, 'section').filter(el => attr(el, 'class') === 'reading-section');
  const ids = sections.map(section => attr(elements(section, 'h2')[0], 'id'));
  assert.deepEqual(ids, ['meaning', 'reflection', 'movement', 'body', 'understanding', 'comparison', 'sources']);
  const contents = elements(main, 'nav').find(el => attr(el, 'aria-label') === 'Contents');
  assert.deepEqual(hrefs(contents), ids.map(id => '#' + id));
  for (const section of sections) assert.equal(attr(elements(section, 'h2')[0], 'tabindex'), '-1');
  for (const id of ['speaking-analysis', 'typing-analysis', 'expressivity-analysis']) {
    const headline = elements(main, 'h3').find(el => attr(el, 'id') === id);
    assert.equal(attr(headline, 'tabindex'), '-1');
    assert.deepEqual(hrefs(headline), ['#primary-header']);
  }
  const tables = elements(sections[5], 'table');
  assert.deepEqual(tables.map(table => text(elements(table, 'caption')[0])), [
    'Illustrative speech-feature count', 'Four-finger US QWERTY keyboard model'
  ]);
  for (const table of tables) {
    const [head, ...rows] = elements(table, 'tr');
    assert.deepEqual(elements(head, 'th').map(th => attr(th, 'scope')), ['col', 'col', 'col']);
    assert.ok(rows.every(row => attr(elements(row, 'th')[0], 'scope') === 'row'));
  }
  const values = table => elements(table, 'tr').slice(1).map(row => elements(row, 'td').map(text));
  assert.deepEqual(values(tables[0]), [['14', '10'], ['2', '2'], ['4', '2'], ['20', '14'], ['1.43', '1.40']]);
  assert.deepEqual(values(tables[1]), [['93.3', '53.0'], ['14', '10'], ['107', '63']]);
  assert.match(text(sections[0]), /Bledsoe/);
  assert.match(text(sections[1]), /Memento mori/i);
  assert.match(text(sections[2]), /SCA14/);
  assert.match(text(sections[6]), /direct observation/i);
  assert.equal(elements(main, 'select').length, 0, 'reader preferences belong in the footer dialog');
  const mainButtons = elements(main, 'button');
  assert.equal(mainButtons.length, 1);
  const [headingSettings] = mainButtons;
  assert.equal(text(headingSettings).trim(), 'Settings');
  const siblings = heading[0].parentNode.childNodes.filter(el => el.tagName);
  assert.equal(siblings[siblings.indexOf(heading[0]) - 1], headingSettings,
    'Settings immediately precedes the primary heading');
  assert.equal(elements(main, 'article').length, 0);
  const details = select(main, el => attr(el, 'class') === 'reading-details')[0];
  const footer = elements(doc, 'footer')[0];
  const [settings] = elements(footer, 'dialog');
  assert.equal(elements(doc, 'dialog').length, 1);
  assert.equal(attr(settings, 'id'), 'reading-settings');
  assert.equal(attr(settings, 'open'), undefined, 'the settings start closed');
  const title = select(settings, el => attr(el, 'id') === attr(settings, 'aria-labelledby'))[0];
  assert.match(text(title), /reading settings/i);
  const controls = elements(settings, 'select');
  assert.deepEqual(controls.map(el => attr(el, 'id')),
    ['reading-choice', 'text-size-choice', 'spacing-choice', 'measure-choice']);
  assert.equal(elements(doc, 'select').length, controls.length);
  for (const control of controls) {
    assert.ok(elements(settings, 'label').some(label => attr(label, 'for') === attr(control, 'id')));
  }
  const options = elements(controls[0], 'option');
  assert.deepEqual(options.map(option => attr(option, 'value')), ['system', 'light', 'dark']);
  assert.deepEqual(options.map(text), ['Automatic', 'Light', 'Dark']);
  const explanationId = attr(controls[0], 'aria-describedby');
  const explanation = select(settings, el => attr(el, 'id') === explanationId)[0];
  assert.match(text(explanation), /light imagery/i);
  assert.match(text(explanation), /direct testimony/i);
  const dialogButtons = elements(settings, 'button');
  assert.equal(elements(doc, 'button').filter(el => !dialogButtons.includes(el)).length, 2);
  const logo = elements(footer, 'button').find(el => attr(el, 'class') === 'footer-logo');
  assert.equal(attr(logo, 'aria-label'), 'Reading settings');
  assert.equal(attr(logo, 'title'), undefined);
  for (const trigger of [headingSettings, logo]) {
    assert.equal(attr(trigger, 'aria-haspopup'), 'dialog');
    assert.equal(attr(trigger, 'commandfor'), attr(settings, 'id'));
    assert.equal(attr(trigger, 'command'), 'show-modal');
  }
  assert.equal(select(footer, el => attr(el, 'role') === 'tooltip').length, 0);
  const traffic = details.childNodes.find(node => node.tagName);
  assert.equal(traffic.tagName, 'dl');
  assert.deepEqual(elements(traffic, 'dt').map(text), ['Traffic']);
  assert.deepEqual(elements(traffic, 'dd').map(node => text(node).trim()), [
    expectedTraffic + ' Railway counts GET / responses with HTTP 200, including repeat and automated requests.'
  ]);
  assert.deepEqual(elements(details, 'p').map(p => text(p).trim()), [
    'Tracking · Google Tag Manager (GTM-TMB9CVJW)', '© 2026 R.A. Jacob Martone'
  ]);
  assert.deepEqual(hrefs(details), []);
  const bodyText = text(elements(doc, 'body')[0]);
  assert.equal(bodyText.match(/GTM-TMB9CVJW/g)?.length, 1);
  assert.equal(bodyText.match(/© 2026 R\.A\. Jacob Martone/g)?.length, 1);
  assert.equal(select(traffic, el => attr(el, 'data-traffic-summary') !== undefined).length, 1);
  assert.doesNotMatch(text(footer), /©|Traffic|homepage requests|Tracking|Google Tag Manager|GTM-TMB9CVJW/);
  assert.match(text(elements(footer, 'a')[0]).trim(), /^grwtsk\/math\b/);
  assert.deepEqual(hrefs(footer), ['https://github.com/grwtsk/math']);
  const graph = JSON.parse(text(analyticsScripts(doc).structured))['@graph'];
  assert.ok(graph.some(entry => entry['@type'] === 'WebSite'));
  const page = graph.find(entry => entry['@id'] === 'https://grwtsk.com/');
  assert.equal(page['@type'], 'WebPage');
  assert.equal(text(elements(doc, 'title')[0]), 'GRWTSK');
  const description = 'A personal statement from GRWTSK.';
  assert.equal(page.description, description);
  const meta = elements(doc, 'meta');
  assert.equal(attr(meta.find(node => attr(node, 'name') === 'description'), 'content'), description);
  assert.equal(attr(meta.find(node => attr(node, 'property') === 'og:description'), 'content'), description);
  assert.equal(page.mainEntity, undefined);
  assert.equal(page.hasPart, undefined);
  assert.ok(!graph.some(entry => entry['@type'] === 'Article'));
  assert.equal(attr(elements(doc, 'meta').find(node => attr(node, 'property') === 'og:type'), 'content'), 'website');
  assert.equal(attr(elements(doc, 'link').find(node => attr(node, 'rel') === 'canonical'), 'href'), 'https://grwtsk.com/');
}

test('homepage statement and subtitle, complete article permalinks and response metadata', t => {
  const dir = temporary(t), data = join(dir, 'data', 'articles'), out = join(dir, 'site');
  mkdirSync(join(dir, 'data', 'organizations'), { recursive: true });
  writeFileSync(join(dir, 'data', 'organizations', 'example.json'), '{"organization":"Synthetic test resource"}\n');
  mkdirSync(join(dir, 'data', 'evidence'), { recursive: true });
  writeFileSync(join(dir, 'data', 'evidence', 'example.json'), '{"evidence":"Synthetic test evidence"}\n');
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, 'README.md'), '# Articles\n');
  fixture(data, 'older', '2026-11-24T00:00:00Z');
  fixture(data, 'newer', '2026-11-24T01:21:26-08:00', {
    title: 'Newest </script><script>alert(1)</script>',
    response: true,
    status: '---\nstatus: sent\nsends:\n  - at: "2026-11-24T12:00:00Z"\n    recipient: Agency\n    method: Email\n---\n'
  });
  const result = run(data, out);
  assert.equal(result.status, 0, result.stderr);
  const home = readFileSync(join(out, 'index.html'), 'utf8');
  assert.deepEqual(readdirSync(join(out, 'articles')).sort(), ['newer', 'older']);
  assert.doesNotMatch(home, /Synthetic test (resource|evidence)/);
  const page = readFileSync(join(out, 'articles/newer/index.html'), 'utf8');
  const homeDoc = parse(home), articleDoc = parse(page);
  checkHomepage(homeDoc);
  assert.match(text(elements(articleDoc, 'footer')[0]), /© 2026 R\.A\. Jacob Martone/);
  assert.doesNotMatch(home, /Newest|Full article text|2026-11-24|\bletter archive\b|\/articles\/|\bstatus:|\bsends:|\bresponses:/i);
  const full = elements(articleDoc, 'article')[0];
  assert.equal(elements(articleDoc, 'h1').length, 1);
  assert.equal(text(elements(full, 'h1')[0]), 'Newest </script><script>alert(1)</script>');
  const older = parse(readFileSync(join(out, 'articles/older/index.html'), 'utf8'));
  assert.equal(text(elements(older, 'h1')[0]), 'older');
  assert.equal(articleSchema(older).dateCreated, '2026-11-24T00:00:00Z');
  assert.ok(text(full).includes('Full article text.'));
  assert.equal(elements(full, 'table').length, 1);
  const repoResponse = 'https://github.com/grwtsk/grwtsk.com/blob/main/source/data/articles/newer/in/agency.md';
  assert.ok(hrefs(full).includes(repoResponse));
  assert.ok(hrefs(articleDoc).includes('https://example.org/record'));
  assert.ok(elements(articleDoc, 'dd').some(dd => text(dd) === 'Sent'));
  assert.deepEqual(elements(articleDoc, 'nav').map(hrefs), [['#main']]);
  const schema = articleSchema(articleDoc);
  assert.equal(schema.dateCreated, '2026-11-24T01:21:26-08:00');
  assert.equal(schema.headline, 'Newest </script><script>alert(1)</script>');
  assert.equal(schema.url, 'https://grwtsk.com/articles/newer/');
  assert.equal(schema.subjectOf[0].url, repoResponse);
  assert.equal(schema.subjectOf[0]['@type'], 'Message');
  assert.equal(schema.subjectOf[0].dateReceived, '2026-11-25T10:00:00Z');
  assert.equal(schema.subjectOf[0].about['@id'], schema['@id']);
  assert.equal(schema.subjectOf[0].citation, 'https://example.org/record');
  assert.equal(schema.mainEntityOfPage['@id'], schema.url);
  assert.equal(attr(full, 'id'), 'article');
  assert.equal(attr(full, 'data-status'), 'sent');
  assert.equal(attr(full, 'data-slug'), 'newer');
  assert.equal(attr(elements(full, 'data')[0], 'value'), 'sent');
  assert.equal(text(elements(full, 'data')[0]), 'Sent');
  assert.equal(attr(elements(articleDoc, 'meta').find(x => attr(x, 'property') === 'og:type'), 'content'), 'article');
  assert.ok(!elements(articleDoc, 'meta').some(x => attr(x, 'property') === 'article:published_time'));
  assert.equal(schema.datePublished, undefined);
  const graph = JSON.parse(text(analyticsScripts(articleDoc).structured))['@graph'];
  const articlePage = graph.find(entry => entry['@id'] === schema.url);
  assert.equal(articlePage.mainEntity['@id'], schema['@id']);
  assert.ok(graph.some(entry => entry['@type'] === 'WebSite'));
  assert.equal(attr(elements(articleDoc, 'link').find(link => attr(link, 'rel') === 'canonical'), 'href'), schema.url);
});

test('unsent outgoing drafts are ignored and do not alter empty correspondence fields', t => {
  const dir = temporary(t), data = join(dir, 'data'), out = join(dir, 'site');
  const article = fixture(data, 'only', '2026-11-24T00:00:00Z');
  writeFileSync(join(article, 'in/.gitkeep'), '\n');
  writeFileSync(join(article, 'out/.gitkeep'), '\n');
  writeFileSync(join(article, 'out/draft.md'), '# UNSENT\n\nSynthetic unsent draft.\n');
  writeFileSync(join(article, 'out/response-shaped.md'), '---\ntitle: Synthetic response-shaped draft\nfrom: Synthetic\nreceived_at: "2026-11-25T10:00:00Z"\n---\n\nStill unsent.\n');
  const result = run(data, out);
  assert.equal(result.status, 0, result.stderr);
  const home = readFileSync(join(out, 'index.html'), 'utf8');
  assert.doesNotMatch(home, /Past articles|Synthetic unsent draft|Synthetic response-shaped draft|Still unsent/);
  const page = readFileSync(join(out, 'articles/only/index.html'), 'utf8');
  assert.doesNotMatch(page, /Synthetic unsent draft|Synthetic response-shaped draft|Still unsent/);
  assert.deepEqual(readdirSync(join(out, 'articles/only')), ['index.html']);
  const doc = parse(page);
  const full = elements(doc, 'article')[0];
  assert.equal(attr(full, 'data-status'), 'written');
  assert.equal(attr(elements(full, 'data')[0], 'value'), 'written');
  assert.equal(elements(full, 'dt').length, 3);
  assert.equal(elements(full, 'dd').length, 3);
  assert.equal(elements(full, 'time').length, 1);
  assert.equal(attr(elements(full, 'time')[0], 'datetime'), '2026-11-24T00:00:00Z');
  assert.equal(articleSchema(doc).subjectOf, undefined);
  assert.match(page, /No sends recorded/);
  assert.match(page, /No responses recorded/);
});
const threadSnapshot = `tracked_thread:
  sent_messages: 3
  responses: 2
  delivery_notices: 8
  last_message_at: "2026-11-26T12:00:00-08:00"
`;

test('tracked conversation counts stay distinct from public records and drafts', t => {
  const dir = temporary(t), data = join(dir, 'data'), out = join(dir, 'site');
  fixture(data, 'private', '2026-11-23T12:00:00Z', {
    status: '---\nstatus: sent\nsends: []\n' + threadSnapshot + '---\n'
  });
  const mixed = fixture(data, 'mixed', '2026-11-24T12:00:00Z', {
    status: '---\nstatus: sent\nsends:\n  - at: "2026-11-25T09:00:00Z"\n    recipient: Published agency\n    method: Email\n' + threadSnapshot + '---\n',
    response: true
  });
  writeFileSync(join(mixed, 'out/draft.md'), 'Unsent fixture draft.');
  const result = run(data, out);
  assert.equal(result.status, 0, result.stderr);
  const emptyData = join(dir, 'empty-data'), emptyOut = join(dir, 'empty-site');
  mkdirSync(emptyData);
  const empty = run(emptyData, emptyOut);
  assert.equal(empty.status, 0, empty.stderr);
  assert.deepEqual(readFileSync(join(out, 'index.html')), readFileSync(join(emptyOut, 'index.html')),
    'homepage HTML is independent of letters, sends, replies, and drafts');
  const publicOut = join(dir, 'homepage');
  const production = spawnSync(generator, ['--homepage', publicOut], { encoding: 'utf8' });
  assert.equal(production.status, 0, production.stderr);
  assert.deepEqual(readFileSync(join(publicOut, 'index.html')), readFileSync(join(emptyOut, 'index.html')));
  assert.ok(!readdirSync(publicOut).includes('articles'));
  const page = parse(readFileSync(join(out, 'articles/mixed/index.html'), 'utf8'));
  assert.equal(select(page, el => attr(el, 'data-record-type') === 'send').length, 1);
  assert.equal(select(page, el => attr(el, 'data-record-type') === 'response').length, 1);
  assert.ok(text(page).includes('Published agency'));
  const privatePage = parse(readFileSync(join(out, 'articles/private/index.html'), 'utf8'));
  assert.match(text(privatePage), /Send activity is tracked in the email conversation/);
  assert.match(text(privatePage), /Replies and automated delivery notices are tracked separately/);
  assert.doesNotMatch(text(privatePage), /Sent messages: 3|Replies: 2|Automated delivery notices: 8/);
  assert.doesNotMatch(text(privatePage), /No (sends|responses) recorded/);
});

test('reject raw HTML, dangerous links, invalid dates and inconsistent status before output', t => {
  const dir = temporary(t);
  for (const [i, options] of [
    { body: '<script>alert(1)</script>' },
    { body: '[bad](javascript:alert%281%29)' },
    { writtenAt: 'not-a-date' },
    { status: '---\nstatus: sent\nsends: []\n---\n' },
    { status: '---\nstatus: written\nstatus: sent\nsends: []\n---\n' },
    { status: '---\nstatus: written\n' + threadSnapshot + '---\n' },
    ...[
      threadSnapshot.replace('sent_messages: 3', 'sent_messages: 0'),
      threadSnapshot.replace('delivery_notices: 8', 'delivery_notices: -1'),
      threadSnapshot.replace('responses: 2', 'responses: 1.5'),
      threadSnapshot.replace('  responses: 2\n', ''),
      threadSnapshot.replace('2026-11-26T12:00:00-08:00', '2026-11-20T12:00:00-08:00'),
      threadSnapshot.replace('2026-11-26T12:00:00-08:00', 'unknown')
    ].map(snapshot => ({ status: '---\nstatus: sent\n' + snapshot + '---\n' }))
  ].entries()) {
    const data = join(dir, 'data' + i), out = join(dir, 'site' + i);
    fixture(data, 'bad', options.writtenAt ?? '2026-11-24T00:00:00Z', options);
    assert.notEqual(run(data, out).status, 0);
    assert.throws(() => readFileSync(join(out, 'index.html')));
  }
});
test('production serves only the homepage and its assets', async t => {
  const files = readdirSync(dist, { recursive: true });
  assert.deepEqual(files.filter(path => path.endsWith('.html')), ['index.html']);
  assert.ok(!files.some(path => /^(?:articles|source|data)(?:[\\/]|$)|\.md$/i.test(path)),
    'the production directory excludes archives and source records');
  const server = createStaticServer(dist, async () => ({ date: '2026-12-01', count: 21 })).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const logoFiles = files.filter(file => /\.(?:png|jpe?g|webp|svg|gif|avif)$/i.test(file));
  assert.equal(logoFiles.length, 1, 'the homepage ships one logo file');
  assert.match(logoFiles[0], /\.webp$/i);
  const logo = await fetch(new URL(logoFiles[0], origin));
  assert.equal(logo.status, 200);
  assert.match(logo.headers.get('content-type'), /image\/webp/);
  assert.deepEqual(Buffer.from(await logo.arrayBuffer()),
    readFileSync(join(source, 'generator', 'assets', 'GRWTSK Logo Sprite.webp')),
    'the server returns the supplied sprite byte-for-byte');
  const response = await fetch(origin + '/');
  assert.equal(response.status, 200);
  const policy = response.headers.get('content-security-policy');
  assert.match(policy, /default-src 'none'/);
  const html = await response.text();
  assert.doesNotMatch(html, /correspondence|\bletter archive\b|\/articles\//i);
  const home = parse(html);
  checkHomepage(home, '21 successful homepage requests on December 1, 2026 (Pacific time).');
  const { bootstrap, appearance } = analyticsScripts(home);
  for (const script of [bootstrap, appearance]) {
    const digest = createHash('sha256').update(text(script)).digest('base64');
    assert.ok(policy.includes("'sha256-" + digest + "'"), 'CSP must authorize the exact emitted script');
  }
  assert.match(policy, /script-src [^;]*https:\/\/www\.googletagmanager\.com/);
  assert.match(policy, /connect-src [^;]*google-analytics\.com/);
  assert.doesNotMatch(policy, /'unsafe-inline'|'unsafe-eval'/);
  const styles = elements(home, 'link').filter(link => attr(link, 'rel') === 'stylesheet');
  assert.ok(styles.length > 0);
  for (const link of styles) {
    const stylesheet = await fetch(new URL(attr(link, 'href'), origin));
    assert.equal(stylesheet.status, 200);
    assert.match(stylesheet.headers.get('content-type'), /text\/css/);
    assert.doesNotMatch(await stylesheet.text(), /\.(?:letter-body|entry-meta|send-history|responses|archive|return)\b/);
  }
  assert.equal((await fetch(origin + '/healthz')).status, 200);
  for (const path of [
    '/not-a-route/', '/articles/', '/articles/retired/', '/articles/retired/index.html',
    '/source/data/README.md', '/source/data/articles/retired/article.md',
    '/source/data/organizations/outreach-registry.json', '/source/data/evidence/professional-evidence.json',
    '/articles/organizations/', '/articles/evidence/'
  ]) {
    assert.equal((await fetch(origin + path)).status, 404, path);
  }
  assert.equal((await fetch(origin + '/', { method: 'POST' })).status, 405);
  const head = await fetch(origin + '/', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
});

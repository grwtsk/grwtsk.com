import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build, createServer } from 'vite';
import { checkpoints } from '../src/chamber/score/apertures.js';

const configFile = fileURLToPath(new URL('../vite.config.mjs', import.meta.url));

function checkPrefix(config) {
  const bank = readFileSync(new URL('../public/spectrum/freq-00.bin', import.meta.url));
  const prefix = JSON.parse(config.define.__SPECTRAL_PREFIX__);
  assert.equal(prefix.length, 42);
  assert.deepEqual(prefix, [...bank.subarray(0, 3 * checkpoints.at(-1)[1])]);
}

async function bundle(mode) {
  let config;
  const { output } = await build({
    mode,
    configFile,
    build: { write: false },
    logLevel: 'silent',
    plugins: [{ name: 'inspect-build', configResolved(resolved) { config = resolved; } }],
  });
  const files = new Map(output.map(item => [item.fileName, item]));
  const chunks = output.filter(item => item.type === 'chunk');
  const modules = chunks.flatMap(chunk => chunk.moduleIds);
  const html = files.get('index.html').source;
  assert.equal(config.publicDir, '');
  assert.match(html, /<spec-z-app><\/spec-z-app>/);
  assert.match(html, /<footer>\s*<span class="footer-logo"[^>]*><\/span>\s*<\/footer>/);
  assert.equal(chunks.filter(chunk => chunk.isEntry).length, 1);
  assert.ok(modules.some(id => id.endsWith('/src/main.js')));
  assert.ok(!output.some(item => /spectrum\/|piano\/|\.wasm$|\.bin$/.test(item.fileName)));
  return { config, files, chunks, modules, html };
}

test('the shell excludes the active renderer and its data', async () => {
  const { config, files, modules } = await bundle('shell');
  assert.equal(basename(config.build.outDir), '.shell');
  assert.equal(config.define?.__SPECTRAL_PREFIX__, undefined);
  assert.ok(!modules.some(id => /\/src\/colonization\/|\/node_modules\/three\//.test(id)));
  assert.deepEqual([...files.keys()].map(name => name.split('.').at(-1)).sort(), ['css', 'html', 'js', 'webp']);
});

test('development selects the active view without changing the generated document', async t => {
  const server = await createServer({
    configFile,
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    logLevel: 'silent',
  });
  t.after(() => server.close());
  assert.equal(server.config.publicDir, '');
  checkPrefix(server.config);
  const source = readFileSync(new URL('../.generated/index.html', import.meta.url), 'utf8');
  assert.match(source, /src="\/src\/main\.js"/);
  const page = await server.transformIndexHtml('/', source);
  assert.match(page, /src="\/src\/colonization\/entry\.js"/);
  assert.doesNotMatch(page, /src="\/src\/main\.js"/);
});

async function checkView(mode, directory, base) {
  const { config, files, chunks, modules, html } = await bundle(mode);
  assert.equal(basename(config.build.outDir), directory);
  assert.equal(config.base, base);
  checkPrefix(config);
  assert.ok(modules.some(id => id.endsWith('/src/colonization/entry.js')));
  assert.ok(modules.some(id => id.includes('/node_modules/three/')));
  assert.ok(!modules.some(id => id.endsWith('/src/colonization/annotations.js')));
  for (const chunk of chunks) {
    assert.doesNotMatch(chunk.code, /__SPECTRAL_PREFIX__/);
    for (const id of [...chunk.imports, ...chunk.dynamicImports]) assert.ok(files.has(id), id);
  }
  const entry = chunks.find(chunk => chunk.isEntry);
  assert.ok(html.includes(`src="${base}${entry.fileName}"`));
  const sheets = [...files.keys()].filter(name => name.endsWith('.css'));
  assert.equal(sheets.length, 2);
  const shell = sheets.find(name => html.includes(`href="${base}${name}"`));
  assert.ok(shell);
  const view = sheets.find(name => name !== shell);
  assert.ok(!html.includes(view), 'the view stylesheet stays scoped to the presentation');
  assert.doesNotMatch(files.get(view).source, /\.annotation\b|\b(?:svg|polyline)\b/);
  assert.ok(chunks.some(chunk => chunk.code.includes(basename(view))));
  const css = files.get(shell).source;
  const mark = [...files.keys()].find(name => name.endsWith('.webp'));
  assert.ok(mark && css.includes(base === '/' ? '/' + mark : './' + basename(mark)));
  return chunks;
}

test('the default public build mounts colonization with only the smallest aperture', async () => {
  const chunks = await checkView(undefined, 'dist', '/');
  const code = chunks.map(chunk => chunk.code).join('\n');
  assert.match(code, /three\.js authors/);
  assert.match(code, /Michael Mclaughlin/);
});

test('the standalone build keeps the same view with relative assets',
  () => checkView('colonization', '.colonization', './'));

import { defineConfig } from 'vite';
import { join } from 'node:path';
import { createReadStream, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { serveSpecPage } from './spec-pages.mjs';
import { roots } from './src/chamber/voices.js';

const root = fileURLToPath(new URL('./.generated/', import.meta.url));
const src = fileURLToPath(new URL('./src', import.meta.url));
const colonization = {
  entry: '/src/colonization/entry.js',
  licenses: ['three/LICENSE', 'decimal.js/LICENCE.md'],
  assets: [...roots.map(key => 'piano/' + key + '.mp3'), 'piano/LICENSE.txt'],
  define() {
    return { __COLONY__: readFileSync(join(root, 'colony.json'), 'utf8') };
  },
};

// Choose the public presentation here. The generator always emits the bare host.
function targetFor(mode) {
  if (mode === 'shell') return { directory: '.shell' };
  if (mode === 'colonization') return { directory: '.colonization', view: colonization, base: './' };
  return { directory: 'dist', view: colonization };
}

function specPages(directory) {
  const middleware = render => (req, res, next) => {
    serveSpecPage(req, res, render).then(served => { if (!served) next(); }, next);
  };
  return {
    name: 'spec-pages',
    // Available for inspection without loading the index on a normal visit.
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'bud-primes.json',
        source: readFileSync(join(root, 'bud-primes.json')) });
    },
    configureServer(server) {
      server.middlewares.use(middleware(() =>
        server.transformIndexHtml('/index.html', readFileSync(join(root, 'index.html'), 'utf8'))));
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware(() => readFileSync(join(directory, 'index.html'))));
    },
  };
}

function presentationEntry({ entry, assets = [] }) {
  // Only the current view's declared files are served or copied. The
  // spectrum inputs and unrelated files under public/ stay private.
  const sources = new Map(assets.map(file => ['/' + file, new URL('./public/' + file, import.meta.url)]));
  return {
    name: 'presentation-entry',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = sources.get(req.url.split('?')[0]);
        if (!file || !['GET', 'HEAD'].includes(req.method)) return next();
        res.setHeader('Content-Type', file.pathname.endsWith('.mp3') ? 'audio/mpeg' : 'text/plain; charset=utf-8');
        createReadStream(file).on('error', next).pipe(res);
      });
    },
    generateBundle() {
      for (const fileName of assets)
        this.emitFile({ type: 'asset', fileName, source: readFileSync(sources.get('/' + fileName)) });
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        const original = 'src="/src/main.js"';
        if (!html.includes(original)) throw new Error('Expected the generated homepage module');
        return html.replace(original, `src="${entry}"`);
      },
    },
  };
}

function notices(licenses) {
  const texts = licenses.map(file => readFileSync(new URL('./node_modules/' + file, import.meta.url), 'utf8'));
  return '/*!\n' + texts.join('\n') + '\n*/';
}

export default defineConfig(({ mode }) => {
  const { directory, view, base = '/' } = targetFor(mode);
  const outDir = fileURLToPath(new URL('./' + directory + '/', import.meta.url));
  return {
    root,
    base,
    define: view?.define(),
    plugins: [view && presentationEntry(view), directory === 'dist' && specPages(outDir)],
    // Keep the full spectral bank and local fixtures out of development and production.
    publicDir: false,
    esbuild: { legalComments: 'inline' },
    resolve: { alias: { '/src': src } },
    // Serve only the defined spectrum paths and return 404 elsewhere.
    appType: 'mpa',
    server: {
      host: '127.0.0.1',
      fs: {
        strict: true, allow: [root, src],
        // Retain Vite's default denies and keep the generation input private to the build.
        deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', 'colony.json', 'prime-ordinates.bin'],
      },
    },
    preview: { host: '127.0.0.1' },
    build: {
      outDir,
      // Only the single-file export also inlines the 77 KiB piano table.
      // The public chunks each retain their 600 KiB limit. Vite uses kB.
      ...(view && { chunkSizeWarningLimit: (base === './' ? 680 : 600) * 1024 / 1000 }),
      modulePreload: false,
      copyPublicDir: false,
      emptyOutDir: true,
      assetsInlineLimit: 0,
      rollupOptions: {
        input: join(root, 'index.html'),
        // The standalone exporter adds its own notices when inlining the script.
        output: view?.licenses && base === '/' ? {
          banner: chunk => chunk.isEntry ? notices(view.licenses) : '',
          manualChunks: {
            memory: [join(src, 'colonization/memory.js'), join(src, 'colonization/collective.js'),
              join(root, 'zero-piano.js')],
          },
        } : {},
      },
    },
  };
});

import { defineConfig } from 'vite';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('./.generated/', import.meta.url));
const src = fileURLToPath(new URL('./src', import.meta.url));
const colonization = {
  entry: '/src/colonization/entry.js',
  licenses: ['three/LICENSE', 'decimal.js/LICENCE.md'],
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

function presentationEntry(entry) {
  return {
    name: 'presentation-entry',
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
  return {
    root,
    base,
    define: view?.define(),
    plugins: [view && presentationEntry(view.entry)],
    // Keep the full spectral bank and local fixtures out of development and production.
    publicDir: false,
    esbuild: { legalComments: 'inline' },
    resolve: { alias: { '/src': src } },
    // One application at /, with a real 404 for unknown paths.
    appType: 'mpa',
    server: {
      host: '127.0.0.1',
      fs: {
        strict: true, allow: [root, src],
        // Retain Vite's default denies and keep the generation input private to the build.
        deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', 'colony.json'],
      },
    },
    preview: { host: '127.0.0.1' },
    build: {
      outDir: fileURLToPath(new URL('./' + directory + '/', import.meta.url)),
      // The view includes the polar axis selections alongside Three.js.
      ...(view && { chunkSizeWarningLimit: 800 }),
      modulePreload: false,
      copyPublicDir: false,
      emptyOutDir: true,
      assetsInlineLimit: 0,
      rollupOptions: {
        input: join(root, 'index.html'),
        // The standalone exporter adds its own notices when inlining the script.
        output: view?.licenses && base === '/' ? { banner: notices(view.licenses) } : {},
      },
    },
  };
});

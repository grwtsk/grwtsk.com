import { defineConfig } from 'vite';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('./.generated/', import.meta.url));
const src = fileURLToPath(new URL('./src', import.meta.url));
const outDir = fileURLToPath(new URL('./dist/', import.meta.url));
export default defineConfig({
  root,
  publicDir: fileURLToPath(new URL('./public/', import.meta.url)),
  resolve: { alias: { '/src': src } },
  plugins: [{
    name: 'bundle-spectral-inputs',
    generateBundle() {
      // Emit only assets whose readers survived the current entry's module graph.
      // No static directory copy, so old views and offline fixtures stay out.
      const included = name => this.getModuleInfo(join(src, 'domain', name))?.isIncluded;
      const inputs = [];
      if (included('affine.js')) inputs.push('affine.wasm');
      if (included('spectrum.js'))
        for (let i = 0; i < 6; i++) inputs.push(`spectrum/freq-0${i}.bin`);
      for (const fileName of inputs)
        this.emitFile({ type: 'asset', fileName, source: readFileSync(new URL('./public/' + fileName, import.meta.url)) });
    }
  }],
  // One application at /, with a real 404 for unknown paths.
  appType: 'mpa',
  server: { host: '127.0.0.1', fs: { strict: true, allow: [root, src] } },
  preview: { host: '127.0.0.1' },
  // The empty entry needs neither a module preload observer nor inline assets.
  build: { outDir, modulePreload: false, copyPublicDir: false, emptyOutDir: true, assetsInlineLimit: 0, rollupOptions: { input: join(root, 'index.html') } }
});

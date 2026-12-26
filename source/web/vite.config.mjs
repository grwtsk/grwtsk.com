import { defineConfig } from 'vite';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { roots } from './src/chamber/piano.js';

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
      // The offline verification fixtures must never enter the published site.
      const inputs = ['affine.wasm', ...Array.from({ length: 6 }, (_, i) => `spectrum/freq-0${i}.bin`)];
      inputs.push('piano/LICENSE.txt', ...roots.map(note => `piano/${note}.mp3`));
      for (const fileName of inputs)
        this.emitFile({ type: 'asset', fileName, source: readFileSync(new URL('./public/' + fileName, import.meta.url)) });
    }
  }, {
    name: 'bundle-font-license',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'Google-Sans-Flex-OFL.txt', source: readFileSync(join(root, 'Google-Sans-Flex-OFL.txt')) });
    }
  }],
  // One application at /, with a real 404 for unknown paths.
  appType: 'mpa',
  server: { host: '127.0.0.1', fs: { strict: true, allow: [root, src] } },
  preview: { host: '127.0.0.1' },
  // Keep assets external under the same-origin Content Security Policy.
  build: { outDir, copyPublicDir: false, emptyOutDir: true, assetsInlineLimit: 0, rollupOptions: { input: join(root, 'index.html') } }
});

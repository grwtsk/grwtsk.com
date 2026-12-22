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
    name: 'bundle-font-license',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'Google-Sans-Flex-OFL.txt', source: readFileSync(join(root, 'Google-Sans-Flex-OFL.txt')) });
    }
  }],
  // One application at /, with a real 404 for unknown paths.
  appType: 'mpa',
  server: { host: '127.0.0.1', fs: { strict: true, allow: [root, src] } },
  preview: { host: '127.0.0.1' },
  // Even small worklets must be external files under the same-origin CSP.
  build: { outDir, emptyOutDir: true, assetsInlineLimit: 0, rollupOptions: { input: join(root, 'index.html') } }
});

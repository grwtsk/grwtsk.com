import { defineConfig } from 'vite';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('./.generated/', import.meta.url));
const outDir = fileURLToPath(new URL('./dist/', import.meta.url));
export default defineConfig({
  root,
  publicDir: false,
  appType: 'mpa',
  server: { host: '127.0.0.1', fs: { strict: true, allow: [root] } },
  preview: { host: '127.0.0.1' },
  build: { outDir, emptyOutDir: true, rollupOptions: { input: join(root, 'index.html') } }
});

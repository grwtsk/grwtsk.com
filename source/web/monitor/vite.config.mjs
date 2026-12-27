import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// A separate entry and output directory keep local controls out of the public bundle.
export default defineConfig({
  root: fileURLToPath(new URL('./', import.meta.url)),
  publicDir: false,
  build: { outDir: '../.monitor', emptyOutDir: true, assetsInlineLimit: 0 },
  plugins: [{
    name: 'monitor-font-license',
    generateBundle() {
      const fileName = 'Google-Sans-Flex-OFL.txt';
      const source = readFileSync(new URL('../../generator/assets/' + fileName, import.meta.url));
      this.emitFile({ type: 'asset', fileName, source });
    },
  }],
});

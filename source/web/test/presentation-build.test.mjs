import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

// Start from the bare host and mount a different presentation in memory.
test('an unrelated presentation excludes the public renderer and other view assets', async () => {
  const entry = fileURLToPath(new URL('../src/main.js', import.meta.url));
  const { output } = await build({
    mode: 'shell',
    configFile: fileURLToPath(new URL('../vite.config.mjs', import.meta.url)),
    logLevel: 'silent',
    build: { write: false },
    plugins: [{
      name: 'alternate-presentation',
      enforce: 'pre',
      load(id) {
        if (id === entry)
          return `import { PresentationHost } from './presentation.js';
            customElements.define('spec-z-app', PresentationHost);
            document.querySelector('spec-z-app').present(() => document.createElement('aside'));`;
      },
    }],
  });
  const names = output.map(item => item.fileName);
  assert.ok(names.includes('index.html'));
  assert.equal(names.filter(name => name.endsWith('.webp')).length, 1);
  assert.equal(names.filter(name => name.endsWith('.css')).length, 1);
  assert.equal(names.filter(name => name.endsWith('.js')).length, 1);
  assert.ok(!names.some(name => /spectrum|wasm|worker|worklet|paper-|woff2/.test(name)));
  const code = output.find(item => item.type === 'chunk' && item.isEntry).code;
  assert.match(code, /spec-z-app/);
  assert.match(code, /aside/);
  assert.doesNotMatch(code, /chamber-view|Connect MIDI|requestMIDIAccess|AudioContext|WebGLRenderer|__SPECTRAL_PREFIX__/);
  const modules = output.filter(item => item.type === 'chunk').flatMap(chunk => chunk.moduleIds);
  assert.ok(!modules.some(id => /\/src\/colonization\/|\/node_modules\/three\//.test(id)));
});

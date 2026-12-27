// Generate once alongside the HTML. Every Vite mode can reuse the projection
// without reading the six source banks or importing the build-only selector.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileBank } from '../src/colonization/compile.js';
import { perimeterOrder } from '../src/colonization/perimeter.js';

const output = process.argv[2] ?? fileURLToPath(new URL('../.generated/', import.meta.url));
const chunks = Array.from({ length: 6 }, (_, i) => {
  const path = new URL('../public/spectrum/freq-0' + i + '.bin', import.meta.url);
  const bytes = readFileSync(path);
  if (bytes.length !== 3_000_000) throw new Error('Unexpected spectrum bank size: ' + path.pathname);
  return bytes;
});
const state = compileBank(chunks);
writeFileSync(join(output, 'colony.json'), JSON.stringify(state));
console.log('Projected', state.ordinates, 'ordinates onto', state.primes.length, 'primes across',
  perimeterOrder(state.ordinates), 'perimeter roots.');

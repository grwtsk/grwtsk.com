// Generate once alongside the HTML. Every Vite mode can reuse the projection
// without reading the six source banks or importing the build-only selector.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectBank } from '../src/colonization/bank.js';
import { certifyBuds } from '../src/colonization/bud-certificate.js';
import { projectBank } from '../src/colonization/compile.js';
import { projectPiano } from '../src/colonization/zero-piano.js';

const output = process.argv[2] ?? fileURLToPath(new URL('../.generated/', import.meta.url));
const chunks = Array.from({ length: 6 }, (_, i) => {
  const path = new URL('../public/spectrum/freq-0' + i + '.bin', import.meta.url);
  const bytes = readFileSync(path);
  if (bytes.length !== 3_000_000) throw new Error('Unexpected spectrum bank size: ' + path.pathname);
  return bytes;
});
const bank = selectBank(chunks);
console.log('Shared crossings cover every zero through prime', bank.range.lastPrime,
  'with critical ordinate', bank.range.critical.rank);
const state = projectBank(bank);
console.log('Balanced phase arcs selected', state.incidences, 'incidences with',
  bank.refined, 'interval refinements and', bank.oneSided, 'one-sided rows.');
const certificate = certifyBuds(bank, state);
writeFileSync(join(output, 'bud-primes.json'), JSON.stringify(certificate));
console.log('Certified', certificate.budCount, 'bud primes. Minimum separation',
  certificate.minSeparation, 'and maximum advance', certificate.maxAdvance);
const piano = Buffer.from(projectPiano(bank)).toString('base64');
writeFileSync(join(output, 'zero-piano.js'), `export default '${piano}';\n`);
writeFileSync(join(output, 'colony.json'), JSON.stringify(state));
console.log('Projected', state.ordinates, 'ordinates onto', state.primes.length, 'primes across',
  state.vortex.roots.length, 'vortex marks. Spin', state.vortex.spin,
  'with zero current', state.vortex.zeros.current, 'and all-prime tail bounds', state.vortex.bounds);

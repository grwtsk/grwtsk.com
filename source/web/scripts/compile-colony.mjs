// Generate once alongside the HTML. Every Vite mode can reuse the projection
// without loading the generated phase stream or importing the build-only selector.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectBank } from '../src/colonization/bank.js';
import { certifyBuds } from '../src/colonization/bud-certificate.js';
import { projectBank } from '../src/colonization/compile.js';
import { gapSpectrum } from '../src/colonization/zero-gaps.js';
import { projectLight } from '../src/colonization/zero-light.js';
import { projectPiano } from '../src/colonization/zero-piano.js';

const output = process.argv[2] ?? fileURLToPath(new URL('../.generated/', import.meta.url));
// No reference catalogue is used by the build. Only the independent
// prime expansion writes this stream in the staging directory.
const bytes = readFileSync(join(output, 'prime-ordinates.bin'));
if (bytes.length !== 6_000_000 * 3) throw new Error('Incomplete prime spectrum');
const bank = selectBank([bytes]);
console.log('Shared crossings cover every zero through prime', bank.range.lastPrime,
  'with critical ordinate', bank.range.critical.rank);
const state = projectBank(bank);
const gaps = gapSpectrum(bank.heights);
state.vortex.zeros.gaps = gaps;
console.log('Unfolded', gaps.count, 'zero gaps. Maximum CDF error', gaps.maxError,
  'and distance to the β=2 Wigner surmise', gaps.wignerKS);
console.log('Balanced phase arcs selected', state.incidences, 'incidences with',
  bank.refined, 'interval refinements and', bank.oneSided, 'one-sided rows.');
const certificate = certifyBuds(bank, state);
writeFileSync(join(output, 'bud-primes.json'), JSON.stringify(certificate));
console.log('Certified', certificate.budCount, 'bud primes. Minimum separation',
  certificate.minSeparation, 'and maximum advance', certificate.maxAdvance);
const piano = Buffer.from(projectPiano(bank)).toString('base64');
const light = Buffer.from(projectLight(bank)).toString('base64');
writeFileSync(join(output, 'zero-piano.js'),
  `export default '${piano}';\nexport const light = '${light}';\n`);
writeFileSync(join(output, 'colony.json'), JSON.stringify(state));
console.log('Projected', state.ordinates, 'ordinates onto', state.primes.length, 'primes across',
  state.vortex.roots.length, 'vortex marks. Spin', state.vortex.spin,
  'with zero current', state.vortex.zeros.current, 'and all-prime tail bounds', state.vortex.bounds);

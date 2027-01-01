import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Keep the scene self-contained, including the offline HTML export.
const web = fileURLToPath(new URL('../', import.meta.url));
const names = ['fluid', 'gravity', 'lighting', 'receivers', 'exchange', 'surface', 'history', 'diffusion'];
const output = process.argv[2] ?? join(web, '.generated');
mkdirSync(output, { recursive: true });
const stage = mkdtempSync(join(output, '.kernels-'));
try {
  const kernels = {};
  for (const name of names) {
    const path = join(stage, name + '.wasm');
    execFileSync(process.env.RUSTC ?? 'rustc', [
      '--edition=2021', '--crate-type=cdylib', '--target=wasm32-unknown-unknown',
      '-C', 'opt-level=3', '-C', 'panic=abort', '-C', 'strip=symbols',
      '-C', 'link-arg=--export=__heap_base', '-C', 'target-feature=+simd128',
      join(web, 'kernels', name + '.rs'), '-o', path,
    ], { stdio: 'inherit' });
    kernels[name] = readFileSync(path, 'base64');
  }
  const temp = join(stage, 'kernels.js');
  writeFileSync(temp, 'export default ' + JSON.stringify(kernels) + ';\n');
  renameSync(temp, join(output, 'kernels.js'));
} finally {
  rmSync(stage, { recursive: true, force: true });
}

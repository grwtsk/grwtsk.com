import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, renameSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const web = fileURLToPath(new URL('../', import.meta.url));
const source = fileURLToPath(new URL('../../', import.meta.url));
const parserBuild = join(source, 'parser', 'build');
const cargoManifest = join(source, 'generator', 'Cargo.toml');
const suffix = process.platform === 'win32' ? '.exe' : '';
const run = (program, args) => {
  const result = spawnSync(program, args, { stdio: 'inherit', cwd: web });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(program + ' failed: ' + (result.status ?? result.signal));
};
run('cmake', ['-S', join(source, 'parser'), '-B', parserBuild, '-DCMAKE_BUILD_TYPE=Release']);
run('cmake', ['--build', parserBuild, '--config', 'Release', '--parallel']);
run('cargo', ['build', '--locked', '--release', '--manifest-path', cargoManifest, '--target-dir', join(source, 'generator', 'target')]);
const generator = join(source, 'generator', 'target', 'release', 'site-generator' + suffix);
const target = 'wasm32-unknown-unknown';
const affine = join(source, 'affine');
const output = join(affine, 'target');
// rustc also reports the expected directory when the target is absent.
// A system Rust installation may already supply it without rustup.
const libdir = execFileSync(process.env.RUSTC ?? 'rustc', ['--print', 'target-libdir', '--target', target],
  { cwd: web, encoding: 'utf8' }).trim();
if (!existsSync(libdir)) {
  if (!process.env.CI) throw new Error('Install the Rust WebAssembly target with: rustup target add ' + target);
  run('rustup', ['target', 'add', target]);
}
run('cargo', ['build', '--locked', '--release', '--target', target,
  '--manifest-path', join(affine, 'Cargo.toml'), '--target-dir', output]);
const stage = mkdtempSync(join(web, '.generation-'));
const candidate = join(stage, 'site');
const old = join(stage, 'previous');
const live = join(web, '.generated');
try {
  run(generator, ['--homepage', candidate]);
  run(process.execPath, [join(web, 'scripts', 'build-kernels.mjs'), candidate]);
  const solver = join(stage, 'prime-ordinates' + suffix);
  run(process.env.CXX ?? 'c++', ['-O3', '-std=c++17', '-ffp-contract=off',
    join(web, 'scripts', 'prime-ordinates.cpp'), '-o', solver]);
  // The staged solver takes no file inputs. Keep its raw output for verification.
  const ordinates = execFileSync(solver, [], { cwd: stage, maxBuffer: 20_000_000 });
  writeFileSync(join(candidate, 'prime-ordinates.bin'), ordinates);
  run(process.execPath, [join(web, 'scripts', 'compile-colony.mjs'), candidate]);
  const wasm = join(stage, 'affine.wasm');
  copyFileSync(join(output, target, 'release', 'affine.wasm'), wasm);
  renameSync(wasm, join(web, 'public', 'affine.wasm'));
  if (existsSync(live)) renameSync(live, old);
  try { renameSync(candidate, live); }
  catch (error) {
    if (existsSync(old)) renameSync(old, live);
    throw error;
  }
} finally {
  // Only delete the temporary directory owned by this invocation.
  if (!existsSync(old) || existsSync(live)) rmSync(stage, { recursive: true, force: true });
}

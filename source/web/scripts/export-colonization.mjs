// Build a file that also works without a server or a file:// module fetch.
// Only the opt-in build is read. The production dist/ stays untouched.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { roots } from '../src/chamber/voices.js';

const root = new URL('../.colonization/', import.meta.url);
const assets = new URL('assets/', root);
const files = readdirSync(assets);
function asset(pattern) {
  const matches = files.filter(name => pattern.test(name));
  if (matches.length !== 1) throw new Error('Expected one asset matching ' + pattern);
  return matches[0];
}
function data(name, type) {
  return 'data:' + type + ';base64,' + readFileSync(new URL(name, assets)).toString('base64');
}
function substitute(source, needle, value) {
  if (source.split(needle).length !== 2) throw new Error('Unexpected asset reference ' + needle);
  return source.replace(needle, () => value);
}
const read = name => readFileSync(new URL(name, assets), 'utf8');
const entry = asset(/\.js$/), shell = asset(/^index-.*\.css$/);
const view = asset(/^view-.*\.css$/), mark = asset(/\.webp$/);
const samples = Object.fromEntries(roots.map(key => [
  key, readFileSync(new URL('piano/' + key + '.mp3', root)).toString('base64'),
]));
const licenses = ['three/LICENSE', 'decimal.js/LICENCE.md'].map(path =>
  readFileSync(new URL('../node_modules/' + path, import.meta.url), 'utf8'));
licenses.push(readFileSync(new URL('piano/LICENSE.txt', root), 'utf8'));
const script = substitute(read(entry), 'new URL("' + view + '",import.meta.url).href',
  JSON.stringify(data(view, 'text/css')));
const style = substitute(read(shell), './' + mark, data(mark, 'image/webp'));
if (/<\/script|import\.meta\.url/i.test(script) || /<\/style/i.test(style) ||
    licenses.some(text => /<\/script|\*\//i.test(text)))
  throw new Error('Unexpected external reference or markup in inline bundle');
let html = readFileSync(new URL('index.html', root), 'utf8');
html = substitute(html, '<script type="module" crossorigin src="./assets/' + entry + '"></script>',
  '<script type="application/json" id="piano-samples">' + JSON.stringify(samples) + '</script>\n' +
  '<script type="module">\n/*!\n' + licenses.join('\n') + '\n*/\n' + script + '\n</script>');
html = substitute(html, '<link rel="stylesheet" crossorigin href="./assets/' + shell + '">',
  '<style>' + style + '</style>');
const target = new URL('Space-Colonization.html', root);
writeFileSync(target, html);
console.log(fileURLToPath(target));

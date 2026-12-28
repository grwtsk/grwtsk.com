import { checkPrime } from 'node:crypto';
import { promisify } from 'node:util';
import { isPrime } from './src/k-theory/k0.js';

const slug = 'spec-z-the-prime-spectrum-of-the-ring-of-integers';
const root = '/' + slug + '/';
const probablePrime = promisify(checkPrime);

// Use exact model labels throughout the arithmetic window. Larger points
// still have addresses. Bound work on untrusted URLs and run the larger
// primality checks off the HTTP thread, without rounding through Number.
async function closedPoint(label) {
  if (!/^[1-9][0-9]{0,616}$/.test(label)) return false;
  const p = BigInt(label);
  if (p <= 0xffff_ffffn) return isPrime(Number(p));
  return p < (1n << 2048n) && probablePrime(p, { checks: 64 });
}

// The only substitution input is a validated decimal. The generated
// slug occurs in the page's canonical, Open Graph and JSON-LD URLs;
// replacing its segment also works with entity-escaped HTML slashes.
function pointPage(html, label) {
  const title = 'Spec Z: the prime spectrum of the ring of integers';
  return html.toString()
    .replaceAll(slug, slug + '/' + label)
    .replaceAll(title, '(' + label + ') — ' + title)
    .replaceAll('Explore the closed points of Spec ℤ.', 'The closed point (' + label + ') in Spec ℤ.')
    .replace('<spec-z-app>', '<spec-z-app data-prime="' + label + '">');
}

function entryAlias(path) {
  try { return /^\/(?:index(?:\.html)?\/?)?$/.test(decodeURI(path)); }
  catch { return false; }
}

// Serve the same HTML in development, preview and production. Preserve
// the original query on redirects without using it to choose a point.
export async function serveSpecPage(req, res, render) {
  const [path] = req.url.split('?');
  const alias = entryAlias(path);
  if (!alias && path !== '/' + slug && !path.startsWith(root)) return false;
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method not allowed\n');
    return true;
  }
  const part = path.slice(root.length);
  const label = part.endsWith('/') ? part.slice(0, -1) : part;
  if (part && !(await closedPoint(label))) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(req.method === 'HEAD' ? undefined : 'Not found\n');
  } else if (alias || !path.endsWith('/')) {
    const destination = alias ? root : path + '/';
    res.writeHead(308, { Location: destination + req.url.slice(path.length) });
    res.end();
  } else {
    const html = await render();
    const body = label ? pointPage(html, label) : html;
    res.writeHead(200, {
      'Cache-Control': 'no-store', 'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Permissions-Policy': 'camera=(), microphone=(self), geolocation=()',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  }
  return true;
}

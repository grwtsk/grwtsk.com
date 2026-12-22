import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, serialize } from 'parse5';
import sirv from 'sirv';
import { forgetPair, host, macPair } from './local-tls.mjs';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const policy = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self'",
  "connect-src 'self'", "style-src 'self'", "font-src 'self'", "img-src 'self'",
  "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ');

// The production build retains its analytics. Only the local app bundle
// and inert structured data belong on the private microphone page.
function privatePage() {
  const doc = parse(readFileSync(join(dist, 'index.html'), 'utf8'));
  const html = doc.childNodes.find(node => node.tagName === 'html');
  const head = html.childNodes.find(node => node.tagName === 'head');
  head.childNodes = head.childNodes.filter(node => {
    if (node.tagName !== 'script') return true;
    const type = node.attrs.find(attr => attr.name === 'type')?.value;
    return type === 'module' || type === 'application/ld+json';
  });
  return serialize(doc);
}

export async function serveLocal({ key, cert }, port = 5443) {
  const page = privatePage();
  const assets = sirv(dist, { dotfiles: false, extensions: [] });
  const server = createServer({ key, cert, minVersion: 'TLSv1.2' }, (req, res) => {
    res.setHeader('Content-Security-Policy', policy);
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), display-capture=()');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    const authority = host + ':' + req.socket.localPort;
    if (req.headers.host !== authority ||
        (req.headers.origin && req.headers.origin !== 'https://' + authority)) {
      return res.writeHead(403).end();
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    const path = req.url.split('?')[0];
    if (path === '/' || path === '/index.html') {
      res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=(), display-capture=()');
      return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page);
    }
    // Don't expose source, traffic reporting, or alternative copies of the HTML.
    if (path === '/favicon.ico') return res.writeHead(204).end();
    if (path === '/affine.wasm' || /^\/(?:assets|spectrum)\/(?:[\w.-]|%20)+\.(?:js|css|webp|woff2|bin)$/.test(path))
      return assets(req, res);
    res.writeHead(404).end();
  });
  server.headersTimeout = 10000;
  server.requestTimeout = 15000;
  server.listen(port, host);
  await once(server, 'listening');
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--forget')) {
    forgetPair();
  } else {
    const server = await serveLocal(macPair(process.argv.includes('--trust')));
    const url = 'https://' + host + ':' + server.address().port + '/';
    console.log('Zero Locus is listening at ' + url + ' (Ctrl+C to stop)');
    execFileSync('/usr/bin/open', [url]);
  }
}

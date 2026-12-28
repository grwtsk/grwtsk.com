import { createServer } from 'node:http';
import { chmodSync, chownSync, lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sirv from 'sirv';
import { serveSpecPage } from './spec-pages.mjs';
import { createDailyTraffic, previousPacificDay } from './daily-traffic.mjs';
import { memoryHandler } from './memory-http.mjs';

const here = fileURLToPath(new URL('./', import.meta.url));

export function createStaticServer(directory = join(here, 'dist'), getTraffic = createDailyTraffic(), exchange) {
  const memory = exchange && memoryHandler(exchange);
  // Serve the chosen entry verbatim. Reporting and URL parameters never edit the view.
  const homepage = readFileSync(join(directory, 'index.html'));
  const assets = sirv(directory, { etag: true, maxAge: 0, single: false, dotfiles: false });
  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    if (memory && req.url === '/api/memory') return memory(req, res);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Method not allowed\n');
    }
    try {
      if (await serveSpecPage(req, res, () => homepage)) return;
    } catch {
      res.writeHead(503, { 'Cache-Control': 'no-store' });
      return res.end();
    }
    let pathname = (req.url ?? '/').split('?')[0];
    try { pathname = decodeURI(pathname); } catch { /* Leave malformed paths to the static handler. */ }
    if (pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(req.method === 'HEAD' ? undefined : 'ok\n');
    }
    const json = pathname === '/traffic.json';
    if (json || /^\/(?:index(?:\.html)?\/?)?$/.test(pathname)) {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', (json ? 'application/json' : 'text/html') + '; charset=utf-8');
      if (!json) {
        res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
        res.setHeader('Content-Length', homepage.length);
        return res.end(req.method === 'HEAD' ? undefined : homepage);
      }
      let report;
      try {
        report = await getTraffic();
      } catch {
        report = { date: previousPacificDay().date, count: null };
      }
      const { date, count } = report;
      const body = JSON.stringify({ date, count });
      res.setHeader('Content-Length', Buffer.byteLength(body));
      return res.end(req.method === 'HEAD' ? undefined : body);
    }
    assets(req, res, () => {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : 'Not found\n');
    });
  });
}

// The hosted volume is mounted at runtime. Prepare only the drawing's
// private directory and drop privileges before opening SQLite or HTTP.
function memoryPath() {
  if (!process.env.COLONY_VOLUME) return process.env.COLONY_DB || ':memory:';
  const dir = '/data/colonization';
  process.umask(0o077);
  if (!lstatSync('/data').isDirectory()) throw new Error('Invalid data mount');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!lstatSync(dir).isDirectory()) throw new Error('Invalid memory directory');
  if (process.getuid() === 0) {
    chownSync(dir, 10001, 10001);
    chmodSync(dir, 0o700);
    process.setgroups([]);
    process.setgid(10001);
    process.setuid(10001);
  }
  return join(dir, 'memory.sqlite');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
  const path = memoryPath();
  const { openCollective } = await import('./collective.mjs');
  // Hosting providers limit individual values. Concatenate the numbered
  // parts of one private bundle before validating or opening the database.
  function bundle(prefix) {
    return Object.keys(process.env).filter(k => k.startsWith(prefix) && /^\d+$/.test(k.slice(prefix.length)))
      .sort((a, b) => Number(a.slice(prefix.length)) - Number(b.slice(prefix.length)))
      .map(key => process.env[key]).join('');
  }
  const corrections = bundle('COLONY_CORRECTION_');
  let model;
  try {
    model = openCollective(path, { studies: bundle('COLONY_STUDIES_'), corrections });
  } catch (error) {
    // An optional correction may fail validation or roll back. Retain
    // the existing data without replaying either version on fallback.
    if (!corrections) throw error;
    console.error('Study correction deferred', error instanceof RangeError ? error.message : 'storage failure');
    model = openCollective(path);
  }
  if (model.corrected.length) console.log('Collective study timing corrected', model.corrected);
  if (model.imported.length) console.log('Collective study transitions committed', model.imported);
  const server = createStaticServer(undefined, undefined, model.exchange);
  server.on('close', model.close);
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  server.listen(port, '0.0.0.0', () => console.log('Static site listening on port ' + port));
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(1), 10000).unref();
    });
  }
}

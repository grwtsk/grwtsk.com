import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sirv from 'sirv';
import { createInstrument } from './instrument.mjs';
import { createDailyTraffic, previousPacificDay } from './daily-traffic.mjs';

const here = fileURLToPath(new URL('./', import.meta.url));
const summarySlot = /(<span data-traffic-summary(?:="")?>)[\s\S]*?(<\/span>)/;
const displayDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' });

function trafficSummary({ date, count }) {
  const day = new Date(date + 'T00:00:00Z');
  const time = '<time datetime="' + day.toISOString().slice(0, 10) + '">' + displayDate.format(day) + '</time> (Pacific time)';
  if (count === null) return 'The traffic count for ' + time + ' is unavailable.';
  const requests = count === 1 ? 'request' : 'requests';
  return count + ' successful homepage ' + requests + ' on ' + time + '.';
}

function homepageForReading(html, target) {
  const modes = new URL(target, 'http://localhost').searchParams.getAll('reading');
  const [reading] = modes;
  if (modes.length !== 1 || (reading !== 'light' && reading !== 'dark')) return html;
  const option = `<option value="${reading}"`;
  return html.replace(/<select id="reading-choice"[^>]*>[\s\S]*?<\/select>/,
    select => select.replace(option + '>', option + ' selected>'));
}

export function createStaticServer(directory = join(here, 'dist'), getTraffic = createDailyTraffic()) {
  const homepage = readFileSync(join(directory, 'index.html'), 'utf8');
  // A pairing fragment must never be visible to third-party scripts.
  const privatePage = homepage.replace(/<script\b(?![^>]*\btype="(?:module|application\/ld\+json)")[^>]*>[\s\S]*?<\/script>/gi, '');
  const instrument = createInstrument();
  const hasTrafficSummary = summarySlot.test(homepage);
  const assets = sirv(directory, { etag: true, maxAge: 0, single: false, dotfiles: false });
  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    // Allow the affine module to compile while keeping JavaScript eval disabled.
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'wasm-unsafe-eval' 'sha256-ncN3GiMXXUNS5+4lYiHaTmEmdKZkqNRyoFhUZpR8Bco=' https://www.googletagmanager.com; worker-src 'self'; connect-src 'self' https://www.googletagmanager.com https://*.google-analytics.com https://*.google.com; style-src 'self'; font-src 'self'; img-src 'self' https:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    if (req.url === '/mcp' || req.url === '/instrument') return instrument(req, res);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Method not allowed\n');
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
      const pairing = !json && new URLSearchParams(req.url.split('?')[1]).has('instrument');
      if (pairing) {
        res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
      }
      if (pairing || (!json && !hasTrafficSummary)) {
        const body = pairing ? privatePage : homepageForReading(homepage, req.url);
        res.setHeader('Content-Length', Buffer.byteLength(body));
        return res.end(req.method === 'HEAD' ? undefined : body);
      }
      let report;
      try {
        report = await getTraffic();
      } catch {
        report = { date: previousPacificDay().date, count: null };
      }
      const { date, count } = report;
      const body = json ? JSON.stringify({ date, count }) :
        homepageForReading(homepage, req.url).replace(summarySlot, (_, open, close) => open + trafficSummary({ date, count }) + close);
      res.setHeader('Content-Length', Buffer.byteLength(body));
      return res.end(req.method === 'HEAD' ? undefined : body);
    }
    assets(req, res, () => {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : 'Not found\n');
    });
  });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
  const server = createStaticServer();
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

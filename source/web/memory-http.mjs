const maxBytes = 4096;

function sameOrigin({ headers, socket }) {
  const site = headers['sec-fetch-site'];
  if (site && site !== 'same-origin') return false;
  // The page's no-referrer policy can suppress Origin on a local POST.
  const { origin, host } = headers;
  if (!origin || origin === 'null') return site === 'same-origin';
  const protocol = socket.encrypted ? 'https' : headers['x-forwarded-proto'] ?? 'http';
  return (protocol === 'https' || protocol === 'http') && origin === protocol + '://' + host;
}

// A second of burst capacity for fast sweeps. A site-wide bucket also
// covers reconnects. Socket state expires with the connection, no IP log.
function consume(bucket, limit, now) {
  bucket.tokens = Math.min(limit, bucket.tokens + limit * (now - bucket.at) / 1000);
  bucket.at = now;
  if (bucket.tokens < 1) return false;
  bucket.tokens--;
  return true;
}

export function memoryHandler(exchange, now = () => performance.now()) {
  const globalRate = 240, socketRate = 60;
  const shared = { tokens: globalRate, at: now() }, connections = new WeakMap();
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  return async (req, res) => {
    function send(status, value) {
      req.resume();
      const body = JSON.stringify(value ?? { error: status });
      res.writeHead(status, {
        'Cache-Control': 'no-store',
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    }
    if (req.method === 'GET' || req.method === 'HEAD') return send(200, { ready: true });
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, HEAD, POST');
      return send(405);
    }
    if (!sameOrigin(req)) return send(403);
    if (!/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(req.headers['content-type']) ||
        req.headers['content-encoding']) return send(415);
    const at = now();
    let local = connections.get(req.socket);
    if (!local) connections.set(req.socket, local = { tokens: socketRate, at });
    if (!consume(local, socketRate, at) || !consume(shared, globalRate, at)) {
      res.setHeader('Retry-After', '1');
      return send(429);
    }
    if (Number(req.headers['content-length']) > maxBytes) return send(413);
    let data;
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > maxBytes) return send(413);
        chunks.push(chunk);
      }
      data = JSON.parse(utf8.decode(Buffer.concat(chunks)));
    } catch {
      return send(400);
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return send(400);
    try {
      return send(200, exchange(data));
    } catch (error) {
      return send(error instanceof RangeError ? 400 : 503);
    }
  };
}

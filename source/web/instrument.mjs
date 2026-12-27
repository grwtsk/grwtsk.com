// Stateless Streamable HTTP MCP. The only state is an opt-in performance.
// Independent capabilities let a single browser poll and an agent conduct.
// Neither credential is a cookie, a path parameter or an MCP session ID.
import { randomBytes } from 'node:crypto';

const current = '2026-07-28';
const legacy = ['2025-11-25', '2025-06-18', '2025-03-26'];
const supportedVersions = [current, ...legacy];
const serverInfo = { name: 'spec-z', version: '1.0.0' };
const capabilities = { tools: {} };
const instructions = 'Call open_instrument, share only its URL with the artist, then use its private session for commands. The artist must enable sound locally. A queued command is pending, do not repeat it.';
const credential = () => randomBytes(32).toString('base64url');
const tokenPattern = '^[A-Za-z0-9_-]{43}$';
const session = { type: 'string', pattern: tokenPattern, description: 'Private control token returned by open_instrument.' };
const prime = { type: 'integer', minimum: 2, maximum: 827969, description: 'A crossing verified by the browser’s live spectral detector.' };
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const inRange = (n, low, high) => Number.isSafeInteger(n) && n >= low && n <= high;
const crossing = n => inRange(n, prime.minimum, prime.maximum);

function tool(name, description, properties) {
  return {
    name, description,
    inputSchema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
    annotations: { readOnlyHint: name === 'get_state', destructiveHint: false, openWorldHint: false },
  };
}
const tools = [
  tool('open_instrument', 'Create an isolated instrument. Open the private URL in one tab within five minutes and press Space locally to enable audio.', {}),
  tool('get_state', 'Read the paired tab’s current solo or automatic chord, selected primes and spectral state.', { session }),
  tool('select_prime', 'Cue a single detector-selected prime as a solo. Sound only its key when the artist has enabled playback.', { session, prime }),
  tool('next_prime', 'Advance one detected prime and cue its solo in the paired tab.', { session }),
  tool('follow_day', 'Return the paired tab to simultaneous prime chords in the automatic local-day score.', { session }),
  tool('pause', 'Pause the paired instrument.', { session }),
];

function result(data, isError = false) {
  return { isError, structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] };
}
const failure = error => result({ error }, true);

// Return only bounded musical data. Browser text, including error messages,
// must never become instructions or markup in a tool response.
const fields = {
  mode: x => x === 'day' || x === 'step',
  prime: crossing, next: crossing,
  running: x => typeof x === 'boolean',
  primes: x => Array.isArray(x) && x.length <= 88 && x.every(crossing),
  keys: x => Array.isArray(x) && x.length <= 88 && x.every(k => inRange(k, 0, 87)),
  modes: x => inRange(x, 0, 6_000_000),
  bits: x => inRange(x, 0, 32),
  progress: x => Number.isFinite(x) && x >= 0 && x <= 1,
  turn: Number.isFinite,
  error: x => typeof x === 'string' && x.length <= 512,
};
function validAck(ack) {
  return object(ack) && Number.isSafeInteger(ack.id) && ack.id > 0 &&
    object(ack.result) && Object.keys(ack.result).length > 0 &&
    Object.entries(ack.result).every(([key, value]) => Object.hasOwn(fields, key) && fields[key](value));
}

function quota(burst, perSecond) {
  let credit = burst, last = Date.now();
  return now => {
    credit = Math.min(burst, credit + Math.max(0, now - last) * perSecond / 1000);
    last = now;
    if (credit < 1) return false;
    credit--;
    return true;
  };
}

function send(res, status, body) {
  if (res.destroyed || res.writableEnded) return;
  if (body === undefined) return res.writeHead(status).end();
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function respondToPoll(room) {
  const head = room.queue[0];
  if (!room.poll || !head) return;
  head.delivered = true;
  room.poll(200, head.command);
}

function poll(room, { tab, ack }, res, now) {
  if (typeof tab !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(tab))
    return send(res, 400);
  if (room.tab && room.tab !== tab) return send(res, 409);
  if (!room.allow(now)) return send(res, 429);
  if (ack !== undefined) {
    if (!validAck(ack)) return send(res, 400);
    // A lost response may cause an already committed acknowledgement to
    // recur. Only the delivered head can ever advance the queue.
    if (ack.id !== room.acked) {
      const head = room.queue[0];
      if (!head?.delivered || head.command.id !== ack.id) return send(res, 400);
      room.queue.shift();
      room.acked = ack.id;
      head.resolve?.(ack.result.error !== undefined ? failure('The instrument rejected this command.') :
        result({ status: 'acknowledged', id: ack.id, ...ack.result }));
    }
  }
  room.tab = tab;
  room.seen = now;
  room.poll?.(204); // reconnect from the same tab supersedes a pending poll
  const finish = (status, data) => {
    clearTimeout(timer);
    res.removeListener('close', cancel);
    room.poll = null;
    if (status) send(res, status, data);
  };
  const cancel = () => finish();
  const timer = setTimeout(() => finish(204), 10_000);
  res.once('close', cancel);
  room.poll = finish;
  respondToPoll(room);
}

function enqueue(room, name, args) {
  if (room.queue.length >= 8) return failure('Command queue full. Wait for the artist’s tab to respond.');
  const id = ++room.sequence;
  const entry = { command: { id, name } };
  if (name === 'select_prime') entry.command.prime = args.prime;
  room.queue.push(entry);
  const pending = result({ status: 'queued', id });
  if (!room.tab) return pending;
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(pending), 6000);
    entry.resolve = data => { clearTimeout(timer); resolve(data); };
    respondToPoll(room);
  });
}

const limit = 8192;
async function readBody(req) {
  if (Number(req.headers['content-length']) > limit) return;
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) return;
    chunks.push(chunk);
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
}

// Support both the initialize handshake and clients using per-request
// metadata. The latter mirror the method, tool name and version in headers.
function headerName(value) {
  const match = /^=\?base64\?([A-Za-z0-9+/]+=*)\?=$/.exec(value);
  return match ? Buffer.from(match[1], 'base64').toString() : value;
}

export function createInstrument() {
  const controls = new Map(), tabs = new Map();
  const allowOpen = quota(16, 0.2), allowRequest = quota(256, 128);

  function command(name, args, origin, now) {
    const spec = tools.find(t => t.name === name);
    if (!object(args) || Object.keys(args).length !== spec.inputSchema.required.length ||
        !spec.inputSchema.required.every(key => Object.hasOwn(args, key)))
      return failure('Invalid tool arguments.');
    if (name === 'open_instrument') {
      if (controls.size >= 128 || !allowOpen(now)) return failure('Pairing capacity reached. Try again later.');
      const token = credential(), key = credential();
      const room = { token, born: now, seen: now, allow: quota(32, 20), sequence: 0, acked: 0, queue: [] };
      controls.set(key, room);
      tabs.set(token, room);
      return result({ url: origin + '/?instrument#instrument=' + token, session: key });
    }
    const room = controls.get(args.session);
    if (!room) return failure('Invalid or expired session. Pair a new tab with open_instrument.');
    if (!room.allow(now)) return failure('Too many commands. Try again later.');
    if (name === 'select_prime' && !crossing(args.prime)) return failure('Expected a prime from 2 to 827969.');
    return enqueue(room, name, args);
  }

  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const h = req.headers;
    const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(h.host);
    const origin = local ? 'http://' + h.host : 'https://grwtsk.com';
    const browser = req.url === '/instrument';
    const samePage = browser && h['sec-fetch-site'] === 'same-origin' && (!h.origin || h.origin === 'null');
    if (h.origin !== origin && (browser || h.origin !== undefined) && !samePage) return send(res, 403);
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return send(res, 405);
    }
    if (!allowRequest(Date.now())) return send(res, 429);
    if (h['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') return send(res, 415);
    if (!browser) {
      const accept = (h.accept || '').toLowerCase().split(',').map(type => type.split(';')[0].trim());
      if (!accept.includes('application/json') || !accept.includes('text/event-stream')) return send(res, 406);
    }
    let id = null, body;
    const error = (status, code, message, data) =>
      send(res, status, { jsonrpc: '2.0', id, error: { code, message, data } });
    try { body = await readBody(req); } catch {
      return browser ? send(res, 400) : error(400, -32700, 'Parse error');
    }
    if (body === undefined) { req.resume(); return send(res, 413); }
    const now = Date.now();
    for (const [key, room] of controls) {
      if (now - room.born < 86_400_000 && now - room.seen < (room.tab ? 1_800_000 : 300_000)) continue;
      room.poll?.(410);
      controls.delete(key);
      tabs.delete(room.token);
    }
    if (browser) {
      const room = tabs.get(body?.token);
      return room ? poll(room, body, res, now) : send(res, 410);
    }
    if (!object(body) || body.jsonrpc !== '2.0' || typeof body.method !== 'string' ||
        ('id' in body && typeof body.id !== 'string' && !Number.isSafeInteger(body.id)))
      return error(400, -32600, 'Invalid request');
    const { method, params = {} } = body;
    id = body.id ?? null;
    if (!object(params)) return error(400, -32602, 'Invalid params');
    const version = h['mcp-protocol-version'];
    const meta = params._meta;
    const protocol = meta?.['io.modelcontextprotocol/protocolVersion'];
    const modern = version === current || protocol !== undefined;
    if (version && !supportedVersions.includes(version))
      return error(400, -32022, 'Unsupported protocol version', { supported: supportedVersions, requested: version });
    if (modern) {
      if (protocol === undefined || !object(meta?.['io.modelcontextprotocol/clientCapabilities']))
        return error(400, -32602, 'Missing protocol metadata');
      if (version !== protocol || version !== current || h['mcp-method'] !== method ||
          (method === 'tools/call' && headerName(h['mcp-name']) !== params.name))
        return error(400, -32020, 'Header mismatch');
    }
    if (id === null) return send(res, method.startsWith('notifications/') ? 202 : 400);
    const reply = out => send(res, 200, { jsonrpc: '2.0', id, result: modern ?
      { ...out, resultType: 'complete', _meta: { 'io.modelcontextprotocol/serverInfo': serverInfo } } : out });
    if (method === 'ping') return reply({});
    if (method === 'server/discover') return reply({ supportedVersions, capabilities, instructions });
    if (!modern && method === 'initialize') {
      const protocolVersion = legacy.includes(params.protocolVersion) ? params.protocolVersion : legacy[0];
      return reply({ protocolVersion, capabilities, serverInfo, instructions });
    }
    if (method === 'tools/list') return reply({ tools });
    if (method === 'tools/call') {
      if (!tools.some(t => t.name === params.name)) return error(400, -32602, 'Unknown tool');
      return reply(await command(params.name, params.arguments ?? {}, origin, now));
    }
    return error(404, -32601, 'Method not found');
  };
}

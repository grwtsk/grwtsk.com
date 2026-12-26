import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createStaticServer } from '../server.mjs';

const json = 'application/json';
const accept = 'application/json, text/event-stream';
const version = '2026-07-28';
const _meta = {
  'io.modelcontextprotocol/protocolVersion': version,
  'io.modelcontextprotocol/clientCapabilities': {},
};

async function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'instrument-'));
  writeFileSync(join(root, 'index.html'), '<script>gtag()</script><script async src="https://www.googletagmanager.com/gtm.js"></script><script type="module" src="/app.js"></script>');
  const server = createStaticServer(root, () => assert.fail('unexpected traffic request')).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
    rmSync(root, { recursive: true, force: true });
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const post = (path, data, headers = {}, signal) => fetch(origin + path, {
    method: 'POST', headers: { 'content-type': json, accept, ...headers },
    body: typeof data === 'string' ? data : JSON.stringify(data), signal,
  });
  let serial = 0;
  const rpc = (method, params = {}, headers) =>
    post('/mcp', { jsonrpc: '2.0', id: ++serial, method, params }, headers);
  const call = async (name, args = {}) => {
    const response = await rpc('tools/call', { name, arguments: args }, { 'mcp-protocol-version': '2025-11-25' });
    assert.equal(response.status, 200);
    const { result } = await response.json();
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
    return result.structuredContent;
  };
  const open = async () => {
    const { session, url } = await call('open_instrument');
    const token = new URL(url).hash.slice('#instrument='.length);
    assert.match(token, /^[a-zA-Z0-9_-]{43}$/);
    assert.match(session, /^[a-zA-Z0-9_-]{43}$/);
    assert.ok(!url.includes(session));
    assert.equal(url, origin + '/?instrument#instrument=' + token);
    return { session, url, tab: randomUUID(), token };
  };
  const poll = ({ token, tab }, ack, signal) => post('/instrument', { token, tab, ack }, { origin }, signal);
  return { origin, post, rpc, call, open, poll };
}

test('private pairing page blocks third-party code and leaves the ordinary site alone', async t => {
  const { open, origin } = await setup(t);
  const privatePage = await fetch((await open()).url);
  assert.equal(privatePage.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(privatePage.headers.get('content-security-policy'), /https:/);
  assert.equal(await privatePage.text(), '<script type="module" src="/app.js"></script>');
  assert.match(await (await fetch(origin)).text(), /googletagmanager/);
});

test('MCP supports both initialization and per-request discovery, rejecting mismatched metadata', async t => {
  const { rpc, post } = await setup(t);
  const init = await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {} });
  const { result } = await init.json();
  assert.equal(result.protocolVersion, '2025-11-25');
  assert.deepEqual(result.capabilities, { tools: {} });
  assert.equal((await post('/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  assert.deepEqual((await (await rpc('ping')).json()).result, {});
  const headers = { 'mcp-protocol-version': version, 'mcp-method': 'server/discover' };
  const modern = await rpc('server/discover', { _meta }, headers);
  const discovery = (await modern.json()).result;
  assert.equal(discovery.resultType, 'complete');
  assert.ok(discovery.supportedVersions.includes(version));
  assert.deepEqual(discovery.capabilities, { tools: {} });
  const list = (await (await rpc('tools/list')).json()).result.tools;
  assert.deepEqual(list.map(t => t.name), ['open_instrument', 'get_state', 'select_prime', 'next_prime', 'follow_day', 'pause']);
  const select = list.find(t => t.name === 'select_prime').inputSchema;
  assert.deepEqual(select.required, ['session', 'prime']);
  assert.equal(select.additionalProperties, false);
  const requested = { name: 'open_instrument', _meta };
  const tools = { ...headers, 'mcp-method': 'tools/call' };
  const valid = await rpc('tools/call', requested, { ...tools, 'mcp-name': 'open_instrument' });
  assert.equal((await valid.json()).result.isError, false);
  for (const bad of [headers, tools, { ...tools, 'mcp-name': 'pause' }]) {
    const invalid = await rpc('tools/call', requested, bad);
    assert.equal(invalid.status, 400);
    assert.equal((await invalid.json()).error.code, -32020);
  }
  assert.equal((await rpc('server/discover', {}, headers)).status, 400);
  const unknown = await rpc('ping', {}, { 'mcp-protocol-version': '1970-01-01' });
  assert.equal((await unknown.json()).error.code, -32022);
  assert.equal((await rpc('nonexistent')).status, 404);
  assert.equal((await rpc('tools/call', { name: 'play' })).status, 400);
});

test('HTTP rejects cross-origin access, malformed input and unsupported requests', async t => {
  const { post, rpc, origin, open } = await setup(t);
  const browser = await open();
  for (const path of ['/mcp', '/instrument']) {
    assert.equal((await post(path, {}, { origin: 'https://example.net' })).status, 403);
    assert.equal((await post(path, {}, { origin, 'content-type': 'text/html' })).status, 415);
    assert.equal((await post(path, { ...browser, ack: { id: 1, result: { error: 'x'.repeat(8192) } } }, { origin })).status, 413);
  }
  assert.equal((await post('/instrument', browser)).status, 403);
  assert.equal((await fetch(origin + '/mcp')).status, 405);
  assert.equal((await rpc('ping', {}, { accept: 'text/plain' })).status, 406);
  assert.equal((await post('/mcp', '{')).status, 400);
  assert.equal((await post('/mcp', [])).status, 400);
  assert.equal((await post('/mcp', { jsonrpc: '2.0', id: null, method: 'ping' })).status, 400);
  assert.equal((await post('/', {})).status, 405);
});

test('only the paired tab receives ordered commands, with idempotent acknowledgements', async t => {
  const { open, call, poll } = await setup(t);
  const a = await open(), b = await open();
  const { session } = a;
  assert.ok((await call('next_prime', { session: a.token })).error);
  assert.equal((await poll({ ...a, token: session })).status, 410);
  assert.ok((await call('next_prime', { session, script: 'ignored' })).error);
  for (const prime of [1, '3', 2.5, 827970]) assert.ok((await call('select_prime', { session, prime })).error);
  assert.deepEqual(await call('select_prime', { session, prime: 89 }), { status: 'queued', id: 1 });
  assert.deepEqual(await call('next_prime', { session }), { status: 'queued', id: 2 });
  assert.deepEqual(await call('pause', { session: b.session }), { status: 'queued', id: 1 });
  const first = { id: 1, name: 'select_prime', prime: 89 };
  assert.deepEqual(await (await poll(a)).json(), first);
  assert.deepEqual(await (await poll(a)).json(), first);
  assert.equal((await poll({ ...a, tab: b.tab })).status, 409);
  assert.deepEqual(await (await poll(b)).json(), { id: 1, name: 'pause' });
  const ack = { id: 1, result: { prime: 89 } };
  assert.equal((await poll(a, { ...ack, id: 2 })).status, 400);
  assert.equal((await poll(a, { id: 1, result: { code: '<script>bad()</script>' } })).status, 400);
  const next = { id: 2, name: 'next_prime' };
  assert.deepEqual(await (await poll(a, ack)).json(), next);
  assert.deepEqual(await (await poll(a, ack)).json(), next);
});

test('live long polls deliver browser state through MCP without forwarding arbitrary strings', async t => {
  const { open, call, poll } = await setup(t);
  const room = await open(), { session } = room;
  await call('next_prime', { session });
  await poll(room);
  const receiver = poll(room, { id: 1, result: { prime: 89 } });
  const reply = call('get_state', { session });
  const read = await (await receiver).json();
  assert.equal(read.name, 'get_state');
  const state = { mode: 'step', prime: 89, next: 97, running: true, primes: [83, 89], keys: [83, 1],
    modes: 6000000, bits: 19, progress: 0.5, turn: 3 };
  const listen = poll(room, { id: read.id, result: state });
  assert.deepEqual(await reply, { status: 'acknowledged', id: read.id, ...state });
  const bad = call('select_prime', { session, prime: 91 });
  const rejection = await (await listen).json();
  assert.equal(rejection.prime, 91);
  const stop = new AbortController();
  const wait = poll(room, { id: rejection.id, result: { error: '<script>bad()</script>' } }, stop.signal)
    .catch(e => assert.equal(e.name, 'AbortError'));
  assert.deepEqual(await bad, { error: 'The instrument rejected this command.' });
  stop.abort();
  await wait;
});

test('queue, pairing rate and unused session life are bounded', async t => {
  const { open, call, poll } = await setup(t);
  const a = await open();
  for (let i = 1; i <= 8; i++) assert.equal((await call('next_prime', { session: a.session })).id, i);
  assert.ok((await call('next_prime', { session: a.session })).error);
  for (let i = 1; i < 16; i++) await open();
  assert.ok((await call('open_instrument')).error);
  const later = Date.now() + 301000;
  t.mock.method(Date, 'now', () => later);
  assert.equal((await poll(a)).status, 410);
  assert.ok((await call('get_state', { session: a.session })).error);
});

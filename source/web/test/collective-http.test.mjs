import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Agent, createServer, request } from 'node:http';
import test from 'node:test';
import { memoryHandler } from '../memory-http.mjs';

async function site(t, exchange, now) {
  const server = createServer(memoryHandler(exchange, now)).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const url = origin + '/api/memory';
  t.after(() => new Promise(resolve => server.close(resolve)));
  function post(body, headers = {}) {
    return fetch(url, { method: 'POST', duplex: 'half', body,
      headers: { 'Content-Type': 'application/json', Origin: origin, ...headers } });
  }
  return { origin, url, post };
}

test('only same-origin JSON can reach the model, and readiness never exposes learned data', async t => {
  const received = [];
  const { origin, url, post } = await site(t, data => {
    received.push(data);
    return { reply: 11 };
  });
  const get = await fetch(url);
  assert.deepEqual(await get.json(), { ready: true });
  const head = await fetch(url, { method: 'HEAD' });
  assert.equal(await head.text(), '');
  assert.equal(head.headers.get('content-length'), get.headers.get('content-length'));
  const preflight = await fetch(url, { method: 'OPTIONS' });
  assert.equal(preflight.status, 405);
  assert.equal(preflight.headers.get('allow'), 'GET, HEAD, POST');
  for (const response of [get, head, preflight]) {
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('access-control-allow-origin'), null);
  }
  for (const headers of [{ Origin: 'https://other.test' }, { Origin: 'null' },
    { 'Sec-Fetch-Site': 'same-site' }, { 'Sec-Fetch-Site': 'cross-site' },
    { 'Sec-Fetch-Site': 'same-origin', Origin: 'https://other.test' },
    { 'X-Forwarded-Proto': 'https' }]) {
    assert.equal((await post('{}', headers)).status, 403);
  }
  assert.equal((await fetch(url, { method: 'POST', body: '{}',
    headers: { 'Content-Type': 'application/json' } })).status, 403);
  assert.equal((await post('{}', { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await post('{}', { 'Content-Encoding': 'gzip' })).status, 415);
  assert.deepEqual(received, []);
  for (const headers of [{ 'Content-Type': 'application/json; charset=utf-8' },
    { 'Sec-Fetch-Site': 'same-origin', Origin: 'null' },
    { 'X-Forwarded-Proto': 'https', Origin: origin.replace('http:', 'https:') }]) {
    const response = await post('{"prime":7}', headers);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { reply: 11 });
  }
  assert.deepEqual(received, [{ prime: 7 }, { prime: 7 }, { prime: 7 }]);
});

test('cap declared and streaming bytes, require UTF-8 objects and redact validation and storage failures', async t => {
  let calls = 0;
  const { post } = await site(t, data => {
    calls++;
    if (data.invalid) throw new RangeError('invalid private input');
    if (data.failed) throw new Error('private storage path');
    return { ok: true };
  });
  for (const body of ['{', 'null', '[]', '42', Buffer.from('{"x":"\xff"}', 'latin1')])
    assert.equal((await post(body)).status, 400);
  const limit = '{"q":"' + 'x'.repeat(4088) + '"}';
  assert.equal((await post(limit + ' ')).status, 413);
  async function* chunks() { yield limit; yield ' '; }
  assert.equal((await post(chunks())).status, 413);
  assert.equal(calls, 0);
  assert.equal((await post(limit)).status, 200);
  for (const [body, status] of [['{"invalid":true}', 400], ['{"failed":true}', 503]]) {
    const response = await post(body);
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error: status });
  }
  assert.equal(calls, 3);
});

test('a sustained burst is limited before exchange, then recovers on elapsed time', async t => {
  let now = 0, calls = 0;
  const { url, origin } = await site(t, () => ({ count: ++calls }), () => now);
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  t.after(() => agent.destroy());
  async function send() {
    const req = request(url, { agent, method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' } });
    req.end('{}');
    const [res] = await once(req, 'response');
    res.resume();
    await once(res, 'end');
    return res;
  }
  for (let i = 0; i < 60; i++) assert.equal((await send()).statusCode, 200);
  const blocked = await send();
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.headers['retry-after'], '1');
  assert.equal(calls, 60);
  now += 1000;
  assert.equal((await send()).statusCode, 200);
  assert.equal(calls, 61);
});

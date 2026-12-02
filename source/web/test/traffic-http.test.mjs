import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createStaticServer } from '../server.mjs';

test('the daily summary and its JSON use the same report and follow a Pacific-day rollover', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'grwtsk-traffic-http-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, 'index.html'), '<main><span data-traffic-summary>Pending.</span></main>');
  let report = { date: '2026-11-30', count: 0 };
  const server = createStaticServer(directory, async () => report).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;

  const first = await fetch(origin + '/');
  assert.equal(first.status, 200);
  assert.match(await first.text(), /0 successful homepage requests on <time datetime="2026-11-30">November 30, 2026<\/time> \(Pacific time\)\./);
  report = { date: '2026-12-01', count: 1 };
  // Previously cached validators and byte ranges for yesterday must not truncate today's report.
  const headers = { 'If-None-Match': '*', Range: 'bytes=0-4' };
  for (const path of ['/?source=test', '/index.html']) {
    const page = await fetch(origin + path, { headers });
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('cache-control'), 'no-store');
    assert.match(page.headers.get('content-type'), /text\/html/);
    const body = await page.text();
    assert.match(body, /1 successful homepage request on <time datetime="2026-12-01">December 1, 2026<\/time> \(Pacific time\)\./);
    const head = await fetch(origin + path, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-length'), String(Buffer.byteLength(body)));
    assert.equal(await head.text(), '');
  }
  const json = await fetch(origin + '/traffic.json', { headers });
  assert.equal(json.status, 200);
  assert.equal(json.headers.get('cache-control'), 'no-store');
  assert.match(json.headers.get('content-type'), /application\/json/);
  assert.deepEqual(await json.json(), report);
  assert.equal((await fetch(origin + '/traffic.json', { method: 'POST' })).status, 405);

  report = { date: '2026-12-02', count: null };
  const absent = await fetch(origin + '/');
  assert.match(await absent.text(), /The traffic count for <time datetime="2026-12-02">December 2, 2026<\/time> \(Pacific time\) is unavailable\./);
  assert.deepEqual(await (await fetch(origin + '/traffic.json')).json(), report);
});

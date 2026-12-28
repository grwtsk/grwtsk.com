import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createStaticServer } from '../server.mjs';

test('the entry is byte-stable across query strings, report changes and Pacific-day rollover', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'traffic-http-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  // Even a view containing a previous template's exact selectors is opaque to HTTP.
  const html = '<main>ℤ<span data-traffic-summary></span><select id="reading-choice"><option value="dark"></option></select></main>';
  writeFileSync(join(directory, 'index.html'), html);
  let reads = 0;
  let report = { date: '2026-11-30', count: 0 };
  const server = createStaticServer(directory, async () => {
    reads++;
    return report;
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const permalink = '/spec-z-the-prime-spectrum-of-the-ring-of-integers/';
  const headers = { 'If-None-Match': '*', Range: 'bytes=0-4' };

  for (const current of [report, { date: '2026-12-01', count: 1 }, { date: '2026-12-02', count: null }]) {
    report = current;
    const before = reads;
    for (const path of ['/', '/?reading=dark', '/index.html', permalink]) {
      const page = await fetch(origin + path, { headers });
      assert.equal(page.status, 200);
      assert.equal(page.redirected, path !== permalink);
      assert.equal(page.url, origin + permalink + new URL(origin + path).search);
      assert.equal(page.headers.get('cache-control'), 'no-store');
      assert.match(page.headers.get('content-type'), /text\/html/);
      assert.equal(await page.text(), html);
      const head = await fetch(origin + path, { method: 'HEAD', headers });
      assert.equal(head.status, 200);
      assert.equal(head.headers.get('content-length'), String(Buffer.byteLength(html)));
      assert.equal(await head.text(), '');
    }
    assert.equal(reads, before);
    const json = await fetch(origin + '/traffic.json', { headers });
    assert.equal(json.status, 200);
    assert.equal(json.headers.get('cache-control'), 'no-store');
    assert.match(json.headers.get('content-type'), /application\/json/);
    assert.deepEqual(await json.json(), current);
    assert.equal(reads, before + 1);
  }
  assert.equal((await fetch(origin + '/traffic.json', { method: 'POST' })).status, 405);
});

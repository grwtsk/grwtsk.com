import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { generatePair, host } from '../scripts/local-tls.mjs';
import { serveLocal } from '../scripts/secure.mjs';

test('private preview uses a loopback leaf and serves only the isolated player and its assets', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'zero-locus-https-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const tls = generatePair(dir);
  const identity = new X509Certificate(tls.cert);
  assert.equal(identity.ca, false);
  assert.equal(identity.checkIP(host), host);
  assert.equal(identity.checkIP('192.168.1.1'), undefined);
  assert.equal(statSync(join(dir, 'preview-key.pem')).mode & 0o077, 0);
  const server = await serveLocal(tls, 0);
  t.after(() => server.close());
  assert.equal(server.address().address, host);
  function fetchLocal(path, options = {}) {
    return new Promise((resolve, reject) => {
      const req = request({
        host, port: server.address().port, path, ca: tls.cert, agent: false, ...options,
      }, res => {
        let body = '';
        res.on('data', chunk => { body += chunk; });
        res.on('end', () => resolve({
          body, status: res.statusCode, headers: res.headers, trusted: res.socket.authorized,
        }));
      });
      req.on('error', reject);
      req.end();
    });
  }

  await assert.rejects(fetchLocal('/', { ca: [] }), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' });
  const page = await fetchLocal('/');
  assert.equal(page.status, 200);
  assert.equal(page.trusted, true);
  assert.doesNotMatch(page.body, /gtag|googletagmanager|dataLayer|PRIVATE KEY/);
  assert.match(page.body, /<script type="module"[^>]+src="\/assets\//);
  assert.match(page.headers['permissions-policy'], /microphone=\(self\)/);
  const policy = page.headers['content-security-policy'];
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /frame-ancestors 'none'/);
  assert.match(policy, /connect-src 'self';/);
  assert.doesNotMatch(policy, /https?:|unsafe-inline|'unsafe-eval'/);
  assert.equal(page.headers['x-frame-options'], 'DENY');
  assert.equal((await fetchLocal('/index.html')).body, page.body);
  const asset = await fetchLocal('/affine.wasm', { method: 'HEAD' });
  assert.equal(asset.status, 200);
  assert.match(asset.headers['permissions-policy'], /microphone=\(\)/);
  for (const path of ['/index.html/', '/src/main.js', '/preview-key.pem', '/traffic.json', '/.git/config']) {
    const res = await fetchLocal(path);
    assert.equal(res.status, 404);
    assert.match(res.headers['permissions-policy'], /microphone=\(\)/);
  }
  for (const headers of [{ host: '127.0.0.1:1' }, { origin: 'https://example.com' }])
    assert.equal((await fetchLocal('/', { headers })).status, 403);
  assert.equal((await fetchLocal('/', { method: 'POST' })).status, 405);
});

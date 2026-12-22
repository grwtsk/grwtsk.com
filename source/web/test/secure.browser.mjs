// Linux integration check. Only this temporary browser profile trusts the leaf.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { generatePair, host } from '../scripts/local-tls.mjs';
import { serveLocal } from '../scripts/secure.mjs';

const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const home = mkdtempSync(join(tmpdir(), 'zero-locus-chromium-'));
let server, browser;
try {
  const tls = generatePair(home);
  const db = join(home, '.pki', 'nssdb');
  mkdirSync(db, { recursive: true });
  execFileSync('certutil', ['-N', '-d', 'sql:' + db, '--empty-password']);
  execFileSync('certutil', ['-A', '-d', 'sql:' + db, '-n', 'Preview test', '-t', 'P,,',
    '-i', join(home, 'preview.pem')]);
  server = await serveLocal(tls, 0);
  const origin = 'https://' + host + ':' + server.address().port;
  browser = await chromium.launch({
    headless: true, env: { ...process.env, HOME: home },
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => {
    if (msg.type() === 'error' || /content security policy/i.test(msg.text())) errors.push(msg.text());
  });
  await context.route(url => url.origin !== origin, route => {
    errors.push('Off-origin request to ' + route.request().url());
    return route.abort();
  });
  await page.addInitScript(() => {
    const devices = navigator.mediaDevices;
    const capture = devices.getUserMedia.bind(devices);
    devices.getUserMedia = async request => {
      const stream = await capture(request);
      window.testTrack = stream.getAudioTracks()[0];
      return stream;
    };
  });
  const response = await page.goto(origin);
  assert.equal(response.status(), 200);
  assert.ok((await response.securityDetails()).protocol.startsWith('TLS'));
  const play = page.getByRole('button', { name: 'Play', exact: true });
  await play.waitFor();
  assert.equal(await page.evaluate(() => isSecureContext && !window.testTrack && !window.dataLayer), true);
  await play.click();
  await page.waitForFunction(() => !!window.testTrack);
  const settings = await page.evaluate(() => window.testTrack.getSettings());
  assert.equal(settings.echoCancellation, false);
  assert.equal(settings.autoGainControl, false);
  assert.equal(settings.noiseSuppression, false);
  await page.waitForFunction(() => document.querySelector('locus-stage').engine.ambient?.level > 0);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  assert.equal(await page.evaluate(() => window.testTrack.readyState), 'ended');
  assert.deepEqual(errors, []);
  console.log('Verified trusted HTTPS, local requests, unfiltered simulated microphone, live response and Pause.');
} finally {
  await browser?.close();
  server?.close();
  rmSync(home, { recursive: true, force: true });
}

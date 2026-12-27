import { execFile } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { loadRailwayCount, previousPacificDay, trafficTarget } from '../daily-traffic.mjs';

const exec = promisify(execFile);
const fileApi = `repos/${trafficTarget.repository}/contents/${trafficTarget.path}`;
const receiptFile = join(homedir(), 'Library', 'Application Support', 'grwtsk-traffic', 'last-published');

async function ghApi(args) {
  try {
    const { stdout } = await exec('gh', ['api', '--hostname', 'github.com', ...args], { timeout: 25_000 });
    return JSON.parse(stdout);
  } catch {
    throw new Error('GitHub snapshot request failed');
  }
}

async function readSnapshot() {
  const file = await ghApi([fileApi + '?ref=' + encodeURIComponent(trafficTarget.branch)]);
  const { date, count } = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'));
  if (file.type !== 'file' || file.encoding !== 'base64' || !/^[a-f0-9]{40}$/.test(file.sha) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) || (count !== null && !(Number.isSafeInteger(count) && count >= 0))) {
    throw new Error('GitHub snapshot has an invalid format');
  }
  return { date, count, sha: file.sha };
}

async function writeSnapshot({ date, count }, sha) {
  const content = Buffer.from(JSON.stringify({ date, count }) + '\n').toString('base64');
  await ghApi(['--method', 'PUT', fileApi, '-f', 'branch=' + trafficTarget.branch, '-f', 'sha=' + sha,
    '-f', 'message=Update homepage traffic for ' + date + ' [skip ci]', '-f', 'content=' + content]);
}

export async function publishTraffic({
  now = Date.now(), lastPublished = '', read = readSnapshot, load = loadRailwayCount, write = writeSnapshot
} = {}) {
  const window = previousPacificDay(now);
  if (lastPublished === window.date || now < Date.parse(window.endDate) + 10 * 60_000) return;
  const current = await read();
  if (current.date > window.date) return;
  if (current.date === window.date && current.count !== null) return window.date;
  const count = await load(window);
  if (!Number.isSafeInteger(count) || count < 0) throw new Error('Invalid Railway request total');
  await write({ date: window.date, count }, current.sha);
  const confirmed = await read();
  if (confirmed.date !== window.date || confirmed.count !== count) throw new Error('Published count could not be verified');
  return window.date;
}

async function run() {
  let lastPublished = '';
  try {
    lastPublished = (await readFile(receiptFile, 'utf8')).trim();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const date = await publishTraffic({ lastPublished });
  if (date) {
    await mkdir(dirname(receiptFile), { recursive: true });
    const temp = receiptFile + '.' + process.pid;
    await writeFile(temp, date + '\n', { mode: 0o600 });
    await rename(temp, receiptFile);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().catch(() => {
    console.error(new Date().toISOString() + ' Daily traffic update failed. The next run will retry.');
    process.exitCode = 1;
  });
}

import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';

const hour = 3_600_000;
const day = 24 * hour;
const minute = 60_000;
// One destination for both the public reader and the installed Mac publisher.
export const trafficTarget = Object.freeze({
  repository: 'grwtsk/grwtsk.com',
  branch: 'main',
  path: 'source/web/traffic-snapshot.json'
});
const snapshotUrl = `https://raw.githubusercontent.com/${trafficTarget.repository}/${trafficTarget.branch}/${trafficTarget.path}`;
const runRailway = promisify(execFile);
const pacific = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles', year: 'numeric', month: 'numeric', day: 'numeric',
  hour: 'numeric', hourCycle: 'h23'
});

// Express the Pacific clock reading on a UTC calendar so that subtracting a day
// moves one calendar date even when the actual Pacific day is 23 or 25 hours.
function pacificClockHour(instant) {
  const parts = Object.fromEntries(pacific.formatToParts(instant).map(({ type, value }) => [type, value]));
  return Date.UTC(+parts.year, parts.month - 1, +parts.day, +parts.hour);
}

function pacificMidnight(calendarDate) {
  const estimate = calendarDate + (calendarDate - pacificClockHour(calendarDate));
  return estimate + (calendarDate - pacificClockHour(estimate));
}

export function previousPacificDay(now = Date.now()) {
  const today = Math.floor(pacificClockHour(now) / day) * day;
  const yesterday = today - day;
  return {
    date: new Date(yesterday).toISOString().slice(0, 10),
    startDate: new Date(pacificMidnight(yesterday)).toISOString(),
    endDate: new Date(pacificMidnight(today)).toISOString()
  };
}

// Count successful page deliveries across the permalink rollout. A
// redirect followed by a visit contributes only the destination's 200.
const metricsQuery = `query HomepageTraffic($environmentId: String!, $serviceId: String!, $startDate: DateTime!, $endDate: DateTime!) {
  legacy: httpMetrics(environmentId: $environmentId, serviceId: $serviceId, startDate: $startDate, endDate: $endDate,
                      method: "GET", path: "/", statusCode: 200, stepSeconds: 3600) {
    samples { ts value }
  }
  spectrum: httpMetrics(environmentId: $environmentId, serviceId: $serviceId, startDate: $startDate, endDate: $endDate,
                        method: "GET", path: "/spec-z-the-prime-spectrum-of-the-ring-of-integers/", statusCode: 200, stepSeconds: 3600) {
    samples { ts value }
  }
}`;

// Called only by the publisher on the signed-in Mac. Railway resolves its
// existing CLI login locally. The website consumes the published aggregate.
export async function loadRailwayCount({ startDate, endDate }, execute = runRailway) {
  const variables = {
    environmentId: '5dd2ab70-b23d-4907-ad1c-e31e7ff5f8f8',
    serviceId: '93f9b75c-2873-4472-87ea-8ead356fa817', startDate, endDate
  };
  const { stdout } = await execute('railway', ['api', metricsQuery, '--variables', JSON.stringify(variables), '--compact'], {
    encoding: 'utf8', timeout: 30_000, maxBuffer: 64 * 1024
  });
  const result = JSON.parse(stdout);
  if (result.errors?.length) throw new Error('Incomplete Railway metrics');
  const start = Date.parse(startDate) / 1000;
  const end = Date.parse(endDate) / 1000;
  let total = 0;
  // The same hour may appear once per path across all deployments.
  for (const key of ['legacy', 'spectrum']) {
    const samples = result.data?.[key]?.samples;
    if (!Array.isArray(samples)) throw new Error('Incomplete Railway metrics');
    const seen = new Set();
    for (const { ts, value } of samples) {
      if (ts === end) continue; // The ending midnight belongs to the next day.
      if (!Number.isInteger(ts) || ts < start || ts >= end || (ts - start) % 3600 !== 0 || seen.has(ts) ||
          !Number.isSafeInteger(value) || value < 0) throw new Error('Invalid Railway hourly count');
      seen.add(ts);
      total += value;
    }
  }
  if (!Number.isSafeInteger(total)) throw new Error('Invalid Railway daily total');
  return total;
}

function bundledSnapshot() {
  try { return JSON.parse(readFileSync(new URL('./traffic-snapshot.json', import.meta.url), 'utf8')); }
  catch { return null; }
}

async function fetchSnapshot() {
  const response = await fetch(snapshotUrl, {
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(4_000)
  });
  if (!response.ok) throw new Error('Published traffic snapshot unavailable');
  return response.json();
}

function validSnapshot(snapshot, latestDate) {
  if (typeof snapshot?.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(snapshot.date) || snapshot.date > latestDate ||
      !Number.isSafeInteger(snapshot.count) || snapshot.count < 0) return false;
  const instant = Date.parse(snapshot.date + 'T00:00:00Z');
  return Number.isFinite(instant) && new Date(instant).toISOString().startsWith(snapshot.date + 'T');
}

export function createDailyTraffic({ seed = bundledSnapshot(), loadSnapshot = fetchSnapshot, now = Date.now } = {}) {
  let lastGood = validSnapshot(seed, previousPacificDay(now()).date) ? { date: seed.date, count: seed.count } : null;
  let pending = null;
  let retryAt = 0;
  let delay = minute;
  async function refresh(latestDate) {
    try {
      const snapshot = await loadSnapshot();
      if (validSnapshot(snapshot, latestDate) && (!lastGood || snapshot.date > lastGood.date)) {
        lastGood = { date: snapshot.date, count: snapshot.count };
      }
    } catch {
      // Keep displaying the last verified date when the public file is unavailable.
    }
    if (lastGood?.date === latestDate) {
      delay = minute;
      retryAt = 0;
    } else {
      retryAt = Number(now()) + delay;
      delay = Math.min(delay * 2, 5 * minute);
    }
    return lastGood ?? { date: latestDate, count: null };
  }

  return async function readTraffic() {
    const instant = Number(now());
    const latestDate = previousPacificDay(instant).date;
    if (lastGood?.date > latestDate) {
      lastGood = null;
      retryAt = 0;
    }
    if (lastGood?.date === latestDate) return lastGood;
    if (instant < retryAt) return lastGood ?? { date: latestDate, count: null };
    if (!pending) pending = refresh(latestDate).finally(() => { pending = null; });
    return pending;
  };
}

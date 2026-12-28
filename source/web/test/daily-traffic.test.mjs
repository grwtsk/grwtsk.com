import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDailyTraffic, loadRailwayCount, previousPacificDay, trafficTarget } from '../daily-traffic.mjs';

test('completed Pacific calendar days include both clock transitions and year rollover', () => {
  const cases = [
    ['2026-03-09T07:15:00Z', '2026-03-08', '2026-03-08T08:00:00.000Z', '2026-03-09T07:00:00.000Z'],
    ['2026-11-02T08:15:00Z', '2026-11-01', '2026-11-01T07:00:00.000Z', '2026-11-02T08:00:00.000Z'],
    ['2027-01-01T08:15:00Z', '2026-12-31', '2026-12-31T08:00:00.000Z', '2027-01-01T08:00:00.000Z'],
    ['2026-12-02T07:59:59Z', '2026-11-30', '2026-11-30T08:00:00.000Z', '2026-12-01T08:00:00.000Z']
  ];
  for (const [instant, date, startDate, endDate] of cases) {
    assert.deepEqual(previousPacificDay(new Date(instant)), { date, startDate, endDate });
  }
});

test('serves the bundled day, coalesces updates at rollover, and preserves the date on temporary failure', async () => {
  let time = Date.parse('2026-12-02T08:10:00Z');
  let snapshot = { date: '2026-12-01', count: 0 };
  let calls = 0;
  const read = createDailyTraffic({
    seed: snapshot, now: () => time, loadSnapshot: async () => {
      calls++;
      if (!snapshot) throw new Error('network unavailable');
      return snapshot;
    }
  });
  assert.deepEqual(await read(), { date: '2026-12-01', count: 0 });
  assert.equal(calls, 0);
  time = Date.parse('2026-12-03T08:00:00Z');
  snapshot = null;
  const stale = { date: '2026-12-01', count: 0 };
  assert.deepEqual(await Promise.all([read(), read(), read()]), [stale, stale, stale]);
  assert.equal(calls, 1);
  assert.deepEqual(await read(), stale);
  assert.equal(calls, 1);
  time += 61_000;
  snapshot = { date: '2026-12-03', count: 250 };
  assert.deepEqual(await read(), stale);
  assert.equal(calls, 2);
  time += 61_000;
  snapshot = { date: '2026-12-02', count: 12 };
  assert.deepEqual(await read(), stale);
  assert.equal(calls, 2);
  time += 60_000;
  assert.deepEqual(await read(), snapshot);
  assert.deepEqual(await read(), snapshot);
  assert.equal(calls, 3);
  time -= 24 * 3_600_000;
  assert.deepEqual(await read(), { date: '2026-12-01', count: null });
});

test('rejects invalid snapshots, keeps newer dates, and retries the public aggregate without credentials', async t => {
  const latest = '2026-12-01';
  const now = () => Date.parse('2026-12-02T12:00:00Z');
  let snapshot;
  let status = 200;
  let request;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options };
    return Response.json(snapshot, { status });
  });
  const readWith = seed => createDailyTraffic({ now, seed })();
  const fallback = { date: '2026-11-30', count: 37 };
  snapshot = { date: '2026-11-29', count: 5 };
  assert.deepEqual(await readWith(fallback), fallback);
  for (const invalid of [
    null, { date: '2026-02-30', count: 9 }, { date: latest, count: -1 }, { date: latest, count: 0.5 },
    { date: latest, count: '0' }, { date: '2026-12-02', count: 2 }
  ]) {
    snapshot = invalid;
    assert.deepEqual(await readWith(fallback), fallback);
    assert.deepEqual(await readWith(invalid), { date: latest, count: null });
  }
  snapshot = { date: latest, count: 0 };
  status = 503;
  assert.deepEqual(await readWith(null), { date: latest, count: null });
  status = 200;
  assert.deepEqual(await readWith(null), snapshot);
  assert.equal(request.url, `https://raw.githubusercontent.com/${trafficTarget.repository}/main/source/web/traffic-snapshot.json`);
  assert.equal(request.options.headers, undefined);
  assert.equal(request.options.redirect, 'error');
  assert.ok(request.options.signal instanceof AbortSignal);
});

test('local Railway CLI queries the production homepage and rejects incomplete or invalid metrics', async () => {
  const window = previousPacificDay(new Date('2026-12-02T12:00:00Z'));
  const start = Date.parse(window.startDate) / 1000;
  const end = Date.parse(window.endDate) / 1000;
  let payload;
  let invocation;
  const execute = async (name, args, options) => {
    invocation = { name, args, options };
    return { stdout: JSON.stringify(payload) };
  };
  const responseWith = (legacy, spectrum = []) => ({ data: { legacy: { samples: legacy }, spectrum: { samples: spectrum } } });
  payload = responseWith([{ ts: end - 3600, value: 7 }, { ts: start, value: 3 }, { ts: end, value: 99 }]);
  assert.equal(await loadRailwayCount(window, execute), 10);
  assert.equal(invocation.name, 'railway');
  const [subcommand, query, variablesFlag, variables, format] = invocation.args;
  assert.equal(subcommand, 'api');
  assert.match(query, /method: "GET", path: "\/", statusCode: 200, stepSeconds: 3600/);
  assert.match(query, /method: "GET", path: "\/spec-z-the-prime-spectrum-of-the-ring-of-integers\/", statusCode: 200, stepSeconds: 3600/);
  assert.equal(variablesFlag, '--variables');
  assert.equal(format, '--compact');
  assert.deepEqual(JSON.parse(variables), {
    environmentId: '5dd2ab70-b23d-4907-ad1c-e31e7ff5f8f8', serviceId: '93f9b75c-2873-4472-87ea-8ead356fa817',
    startDate: window.startDate, endDate: window.endDate
  });
  payload = responseWith([]);
  assert.equal(await loadRailwayCount(window, execute), 0);
  payload = responseWith([], [{ ts: start, value: 6 }]);
  assert.equal(await loadRailwayCount(window, execute), 6);
  payload = responseWith([{ ts: start, value: 3 }], [{ ts: start, value: 6 }, { ts: end, value: 99 }]);
  assert.equal(await loadRailwayCount(window, execute), 9);
  for (const invalid of [
    {}, { ...responseWith([]), errors: [{ message: 'partial' }] },
    { data: { legacy: { samples: [] } } }, { data: { spectrum: { samples: [] } } },
    responseWith([{ ts: start, value: 1 }, { ts: start, value: 1 }]),
    responseWith([], [{ ts: start, value: 1 }, { ts: start, value: 1 }]),
    responseWith([{ ts: start, value: Number.MAX_SAFE_INTEGER }], [{ ts: start, value: 1 }]),
    responseWith([{ ts: start + 2, value: 5 }]), responseWith([{ ts: start, value: -1 }])
  ]) {
    payload = invalid;
    await assert.rejects(loadRailwayCount(window, execute));
  }
  await assert.rejects(loadRailwayCount(window, async () => { throw new Error('not signed in'); }), /not signed in/);
});

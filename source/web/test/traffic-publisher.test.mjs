import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publishTraffic } from '../scripts/publish-traffic.mjs';

const now = Date.parse('2026-12-02T08:10:00Z');
const prior = { date: '2026-11-30', count: 37, sha: 'original' };
const unexpected = () => assert.fail('unexpected external operation');

test('publisher skips early runs, verified days and snapshots already on main', async () => {
  const options = { now, read: unexpected, load: unexpected, write: unexpected };
  assert.equal(await publishTraffic({ ...options, now: now - 1 }), undefined);
  assert.equal(await publishTraffic({ ...options, lastPublished: '2026-12-01' }), undefined);
  const read = async () => ({ date: '2026-12-01', count: 0 });
  assert.equal(await publishTraffic({ ...options, read }), '2026-12-01');
  assert.equal(await publishTraffic({ ...options, read: async () => ({ date: '2026-12-02', count: 0 }) }), undefined);
});

test('publisher writes only the latest complete Pacific day guarded by the current file SHA', async () => {
  let current = prior;
  const receipt = await publishTraffic({
    now,
    read: async () => current,
    load: async window => {
      assert.equal(window.startDate, '2026-12-01T08:00:00.000Z');
      assert.equal(window.endDate, '2026-12-02T08:00:00.000Z');
      return 0;
    },
    write: async (snapshot, sha) => {
      assert.equal(sha, prior.sha);
      assert.deepEqual(snapshot, { date: '2026-12-01', count: 0 });
      current = { ...snapshot, sha: 'updated' };
    }
  });
  assert.equal(receipt, '2026-12-01');
});

test('publisher retries a conflicting update on its next run and requires readback', async () => {
  const racing = { now, read: async () => prior, load: async () => 9, write: async () => { throw new Error('conflict'); } };
  await assert.rejects(publishTraffic(racing), /conflict/);
  await assert.rejects(publishTraffic({ ...racing, write: async () => {} }), /could not be verified/);
  assert.equal(await publishTraffic({ ...racing, read: async () => ({ date: '2026-12-01', count: 9 }), load: unexpected }), '2026-12-01');
  await assert.rejects(publishTraffic({ ...racing, load: async () => null, write: unexpected }), /Invalid Railway/);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { createDrive, localDay } from '../src/colonization/day.js';

const hour = 3_600_000;
function zone(t, name) {
  const previous = process.env.TZ;
  t.after(() => {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  });
  process.env.TZ = name;
}

test('day length is the interval between local midnights, including fractional clock changes', t => {
  zone(t, 'America/Los_Angeles');
  for (const [tz, first, last] of [
    ['America/Los_Angeles', '2026-01-01T00:00-08:00', '2026-01-02T00:00-08:00'],
    ['America/Los_Angeles', '2026-03-08T00:00-08:00', '2026-03-09T00:00-07:00'],
    ['America/Los_Angeles', '2026-11-01T00:00-07:00', '2026-11-02T00:00-08:00'],
    ['Australia/Lord_Howe', '2026-04-05T00:00+11:00', '2026-04-06T00:00+10:30'],
    ['Australia/Lord_Howe', '2026-10-04T00:00+10:30', '2026-10-05T00:00+11:00'],
    ['America/Sao_Paulo', '2018-11-04T01:00-02:00', '2018-11-05T00:00-02:00'],
  ]) {
    process.env.TZ = tz;
    const start = Date.parse(first), end = Date.parse(last), duration = end - start;
    assert.deepEqual(localDay(start), { start, end, duration, fraction: 0 });
    assert.equal(localDay(start + duration / 2).fraction, 0.5);
    assert.equal(localDay(end - 1).fraction, 1 - 1 / duration);
    assert.equal(localDay(end).fraction, 0);
    // Press late enough to cross midnight before reaching the limit.
    const press = end - hour, drive = createDrive();
    assert.equal(drive.set(1, press), 0);
    assert.equal(drive.read(end), hour / duration);
    assert.equal(drive.read(press + duration - 1), (duration - 1) / duration);
    assert.equal(drive.read(press + duration), 1);
    assert.equal(drive.read(press + 2 * duration), 1);
  }
  assert.throws(() => localDay(NaN), RangeError);
});

test('spring clock jump and repeated autumn hour both preserve real elapsed time', t => {
  zone(t, 'America/Los_Angeles');
  const fraction = iso => localDay(Date.parse(iso)).fraction;
  assert.equal(fraction('2026-03-08T10:00Z'), 2 / 23);
  assert.equal(fraction('2026-11-01T08:30Z'), 1.5 / 25);
  assert.equal(fraction('2026-11-01T09:30Z'), 2.5 / 25);
});

test('one sustained press ignores repeats, skipped frames, rewinds and changes of zone', t => {
  zone(t, 'America/Los_Angeles');
  const drive = createDrive(), now = Date.parse('2026-03-08T12:00Z'), duration = 23 * hour;
  assert.equal(drive.read(now), 0);
  assert.equal(drive.set(-1, now), 0);
  assert.equal(drive.read(now + 1), -1 / duration, 'small nonzero speed survives during a hold');
  assert.equal(drive.set(-1, now + hour), -1 / 23);
  assert.equal(drive.read(now + 0.5 * hour), -1 / 23);
  assert.equal(drive.read(now + hour), -1 / 23);
  process.env.TZ = 'Asia/Tokyo';
  for (let i = 1; i < 100; i++) drive.set(-1, now + i * 123_456);
  assert.equal(drive.read(now + duration - 1), -(duration - 1) / duration);
  assert.equal(drive.read(now + duration), -1);
  assert.equal(drive.read(now + duration + hour), -1);
  assert.throws(() => drive.set(2, now), RangeError);
});

test('reversing through zero keeps the original day and never banks excess speed', t => {
  zone(t, 'America/Los_Angeles');
  const drive = createDrive(), now = Date.parse('2026-11-01T19:00Z'), duration = 25 * hour;
  drive.set(1, now);
  assert.equal(drive.set(-1, now + 2 * duration), 1);
  assert.equal(drive.read(now + 2.5 * duration), 0.5);
  assert.equal(drive.read(now + 3 * duration), 0);
  assert.equal(drive.read(now + 4 * duration), -1);
  assert.equal(drive.set(1, now + 4 * duration), -1);
  assert.equal(drive.read(now + 4.5 * duration), -0.5);
});

test('release coasts with live drag, the next press captures its own day and reset stops immediately', t => {
  zone(t, 'America/Los_Angeles');
  const release = Date.parse('2026-03-09T08:00Z');
  let tau = 0.08;
  const drive = createDrive(() => tau);
  drive.set(1, release - 23 * hour);
  assert.equal(drive.set(0, release), 1);
  assert.equal(drive.read(release + 80), Math.exp(-1));
  tau = 0.16;
  const speed = Math.exp(-1) ** 2;
  assert.equal(drive.set(0, release + 240), speed);
  assert.equal(drive.set(1, release + 240), speed);
  assert.equal(drive.read(release + 240 + 12 * hour), speed + 0.5);
  drive.reset();
  assert.equal(drive.read(release + 240 + 13 * hour), 0);
  drive.set(-1, release);
  assert.equal(drive.set(0, release + 12 * hour), -0.5);
  assert.equal(drive.read(release + 12 * hour + 2000), 0);
  drive.set(1, release);
  assert.equal(drive.set(0, release + 1), 0);
});

test('a delayed paint transfers only its own part of a coast to the fluid', t => {
  zone(t, 'America/Los_Angeles');
  const time = Date.parse('2026-01-15T08:00Z');
  for (const direction of [-1, 1]) {
    const drive = createDrive(() => 0.08);
    drive.set(direction, time - 24 * hour);
    assert.equal(drive.set(0, time), direction);
    const frame = drive.advance(0.01, time + 160);
    assert.equal(frame.speed, direction * Math.exp(-2));
    assert.ok(Math.abs(frame.travel) < 0.01);
    assert.ok(Math.abs(frame.travel - direction * 0.08 * (Math.exp(-1.875) - Math.exp(-2))) < 1e-14);
    assert.deepEqual(drive.advance(0.1, time + 5000), { speed: 0, travel: 0 });
  }
});

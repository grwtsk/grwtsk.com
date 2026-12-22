import assert from 'node:assert/strict';
import test from 'node:test';
import { createAdaptation } from '../src/chamber/memory/adaptation.js';
import { createAnticipation } from '../src/chamber/memory/anticipation.js';
import { createCouncil } from '../src/chamber/memory/council.js';
import { createDuets } from '../src/chamber/memory/duets.js';
import { createEvolution } from '../src/chamber/memory/evolution.js';
import { createForesight } from '../src/chamber/memory/foresight.js';
import { createJourneys } from '../src/chamber/memory/journeys.js';
import { createOutcomes } from '../src/chamber/memory/outcomes.js';
import { createRecurring } from '../src/chamber/memory/recurring.js';
import { createRehearsal } from '../src/chamber/memory/rehearsal.js';
import { archiveByteLimit, createArchive } from '../src/chamber/memory/archive.js';
import { createEchoes } from '../src/chamber/memory/motifs.js';
import { createHorizon } from '../src/chamber/memory/horizon.js';
import { createTime } from '../src/chamber/score/clock.js';
import { createScore } from '../src/chamber/score/closed-points.js';
import { timeGap } from '../src/chamber/score/timing.js';

function chamber() {
  const c = {
    time: createTime(),
    windowProfile: {
      init: () => ({}),
      clamp: (x, a, b) => Math.min(b, Math.max(a, x)),
      span: 58,
      tau: Math.PI * 2,
    },
    points: [2, 41],
    spectralSamples: new Int16Array(42),
    dayTicks: 480004,
    synth: { notes: Array.from({ length: 21 }, (_, i) => i * 2) },
    ink: {},
    view: { paint() {} },
  };
  c.adaptation = createAdaptation(c);
  c.anticipation = createAnticipation(c);
  c.recurring = createRecurring(c);
  c.duets = createDuets(c);
  c.journeys = createJourneys(c);
  c.evolution = createEvolution(c);
  c.rehearsal = createRehearsal(c);
  c.council = createCouncil(c);
  c.outcomes = createOutcomes(c);
  c.foresight = createForesight(c);
  c.score = createScore(c);
  c.horizon = createHorizon(c);
  c.archive = createArchive(c);
  c.echoes = createEchoes(c);
  c.archive.save = (bank, serial) => {
    c.saved = c.archive.encode(bank, serial);
  };
  return c;
}

const leg = () => ({
  x: 5,
  from: 2,
  A: { lead: 5 },
  B: { lead: 11 },
  voiceprint: Array(13).fill(0.57),
  duration: 0.42,
  feel: { gate: 0.25, ratio: 1, answer: 0.45 },
  hits: [{ amp: 0.78 }],
  answers: [{ index: 9 }],
});

function learn() {
  const c = chamber();
  // At the ninth completion the first four-note contour is recalled.
  for (let j = 0; j < 9; j++) c.echoes.complete(leg());
  assert.equal(c.echoes.save().pending.first, 0);
  return c;
}

test('a queued variation survives export, completion, pause and reload in order', () => {
  const c = learn();
  c.synth.playing = true;
  c.synth.audio = { currentTime: 0 };
  c.archive.step();
  c.synth.audio.currentTime = 0.1;
  c.archive.step();
  const queue = [leg(), leg(), leg(), leg()];
  for (const L of queue) c.echoes.prepare(L);
  assert.deepEqual(
    queue.map((L) => L.echo.j),
    [0, 1, 2, 3],
  );
  assert.equal(c.echoes.save().pending.first, 0);
  c.echoes.complete(queue.shift());
  assert.equal(JSON.parse(c.saved).echoes.pending.first, 1);
  assert.notDeepEqual(JSON.parse(c.saved).form, JSON.parse(c.saved).target);
  c.time.leg = queue[0];
  c.echoes.rewind(false);
  const following = leg();
  c.echoes.prepare(following);
  assert.equal(following.echo.j, 2, 'the paused leg retains its reservation');

  const restored = chamber();
  restored.echoes.open(c.saved);
  assert.deepEqual(JSON.parse(restored.saved), JSON.parse(c.saved));
  assert.deepEqual(restored.archive.depth, c.archive.depth);
  for (const expected of queue) {
    const actual = leg();
    restored.echoes.prepare(actual);
    assert.equal(actual.echo.j, expected.echo.j);
    assert.equal(
      actual.echo.m,
      restored.echoes.bank.find((m) => m.id === actual.echo.m.id),
    );
    assert.equal(actual.echo.v, actual.echo.m.current[actual.echo.j]);
    assert.deepEqual(actual.A, expected.A);
    assert.deepEqual(actual.feel, expected.feel);
    restored.echoes.complete(actual);
  }
  assert.equal(restored.echoes.save().pending, null);
  const next = leg();
  restored.echoes.prepare(next);
  assert.equal(next.echo, undefined);
});

test('invalid echo references and measurements fail before any memory is replaced', () => {
  const saved = learn().saved;
  for (const corrupt of [
    (s) => (s.echoes.pending.id = 7),
    (s) => (s.echoes.pending.first = 4),
    (s) => (s.echoes.pending.variation[0].pitch = 99),
    (s) => s.echoes.recent.push(s.echoes.recent[0]),
    (s) => (s.echoes.joining = { at: 1, from: 7, to: 0 }),
    (s) => (s.echoes.rest = s.serial + 8),
    (s) => (s.form[1][0] = 2),
  ]) {
    const changed = JSON.parse(saved);
    corrupt(changed);
    const c = chamber();
    c.echoes.open(JSON.stringify(changed));
    assert.equal(c.echoes.bank.length, 0);
    assert.equal(c.saved, undefined);
    assert.equal(c.echoes.save().pending, null);
  }
  assert.equal(chamber().archive.read(' '.repeat(archiveByteLimit) + saved, []), null);
});

test('older archives restore their resting shape without inventing echoes', () => {
  const legacy = JSON.parse(learn().saved);
  legacy.version = 9;
  delete legacy.form;
  delete legacy.echoes;
  const c = chamber();
  c.echoes.open(JSON.stringify(legacy));
  const migrated = JSON.parse(c.saved);
  assert.equal(migrated.version, 10);
  assert.deepEqual(migrated.form, legacy.target);
  assert.deepEqual(migrated.bank, legacy.bank);
  assert.deepEqual(migrated.echoes, { pending: null, rest: 0, recent: [], joining: null });
});

test('silent timing matches playback over twelve gaps with lag, tempo, clamping and final release', () => {
  const c = chamber();
  let lag = 0.21;
  c.time.queue.push({ timing: { lag } });
  const points = [3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41];
  for (const [j, y] of points.entries()) {
    const ticks = j ? 1 + (y - points[j - 1]) / 2 : 1;
    const sign = j % 2 ? 1 : -1;
    const basis = { ratio: 1 + 0.28 * sign, gate: 0.3, answer: 0.5 };
    const sequence = {
      action: [0, 0, 0, 0, 0, -sign, sign, sign],
      v: { ratio: 1 + sign * 0.18, delay: sign * 0.3, gate: sign * 0.3 },
    };
    c.time.period = j < 5 ? 180 : 230;
    const L = { ...leg(), y, ticks, feel: basis, sequence };
    const played = c.score.dayTiming(L);
    L.feel = played.feel;
    L.duration = played.duration;
    c.time.queue[0] = L;
    const silent = timeGap(played, lag, sequence);
    assert.deepEqual(silent, played);
    assert.deepEqual(c.score.dayTiming(L), played, 'resuming cannot double the action');
    assert.equal(played.feel.ratio, sign === 1 ? 1.45 : 0.66);
    assert.equal(played.feel.gate, sign === 1 ? 0.46 : 0.04);
    const expected =
      j === 11 ? 0 : Math.min(0.43, Math.max(-0.43, lag * 0.46 + (played.feel.ratio - 1) * ticks * 0.84));
    assert.equal(silent.lag, expected);
    assert.ok(
      Math.abs(silent.duration - (86400 / c.dayTicks) * (c.time.period / 180) * (ticks + expected - lag)) <
        1e-12,
    );
    lag = silent.lag;

    L.forecast = { expected: Array(11).fill(0.45) };
    L.interference = { mass: 1, sum: Array(12).fill(0.55) };
    c.horizon.finish(L, {
      frames: 1,
      inputs: Array(8).fill(0),
      high: 0.1,
      low: 0.02,
      total: 0.08,
      burden: 0,
    });
  }
  assert.equal(lag, 0);
  const result = c.horizon.save();
  assert.equal(result.rounds, 1);
  assert.ok(result.rows.every((row) => row[0] === 1 && row.every(Number.isFinite)));
});

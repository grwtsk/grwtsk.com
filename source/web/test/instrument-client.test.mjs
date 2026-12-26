import assert from 'node:assert/strict';
import test from 'node:test';
import { connectInstrument, takePairing } from '../src/chamber/instrument.js';

const token = 'ab-_' + 'z'.repeat(39);
const status = code => new Response(null, { status: code });
const send = (id, name, extra) => Response.json({ id, name, ...extra });

function page(t, path) {
  const location = new URL(path, 'https://example.test');
  const history = {
    state: { test: true },
    replaceState(state, _, url) {
      this.state = state;
      location.href = new URL(url, location);
    },
  };
  for (const [key, value] of Object.entries({ history, location })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }
  return { location, history };
}

function bridge(t, replies) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, ...options, data: JSON.parse(options.body) });
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    return reply ?? status(410);
  });
  return calls;
}

test('only an explicit pairing URL starts polling, and the token is consumed once', async t => {
  const { location, history } = page(t, '/');
  const calls = bridge(t, []);
  for (const path of ['/', '/#instrument=' + token, '/?reading=dark#instrument=' + token,
    '/?instrument=' + token, '/other?instrument#instrument=' + token,
    '/?instrument#instrument=' + token + '&other=1', '/?instrument#instrument=bad']) {
    location.href = new URL(path, location);
    await connectInstrument(takePairing(), assert.fail, new AbortController().signal);
  }
  assert.equal(calls.length, 0);
  location.href = new URL('/?instrument#instrument=' + token, location);
  assert.equal(takePairing(), token);
  assert.equal(location.href, 'https://example.test/?instrument');
  assert.deepEqual(history.state, { test: true });
  assert.equal(takePairing(), null);
});

test('a lost reply or redelivery reuses the acknowledgement without repeating the step', async t => {
  const timer = globalThis.setTimeout;
  const delays = [];
  t.mock.method(globalThis, 'setTimeout', (done, ms) => {
    delays.push(ms);
    return timer(done, 0);
  });
  const calls = bridge(t, [
    status(204), send(1, 'next_prime'), new TypeError('offline'), status(429), status(502),
    send(1, 'next_prime'), status(204), send(1, 'next_prime'), send(2, 'get_state'), status(410),
  ]);
  const executed = [];
  const signal = new AbortController().signal;
  await connectInstrument(token, async command => {
    executed.push(command);
    return { prime: 3 };
  }, signal);
  assert.deepEqual(executed, [{ name: 'next_prime' }, { name: 'get_state' }]);
  assert.deepEqual(delays, [250, 500, 1000]);
  assert.equal(calls.length, 10);
  const { tab } = calls[0].data;
  assert.match(tab, /^[0-9a-f-]{36}$/);
  for (const [i, request] of calls.entries()) {
    assert.equal(request.url, '/instrument');
    assert.equal(request.method, 'POST');
    assert.equal(request.mode, 'same-origin');
    assert.equal(request.redirect, 'error');
    assert.equal(request.referrerPolicy, 'same-origin');
    assert.equal(request.cache, 'no-store');
    assert.equal(request.signal, signal);
    assert.equal(request.headers['Content-Type'], 'application/json');
    const expected = { token, tab };
    if (i >= 2 && i !== 7) expected.ack = { id: i === 9 ? 2 : 1, result: { prime: 3 } };
    assert.deepEqual(request.data, expected);
  }
});

test('commands use only expected arguments and failures cannot expose private errors', async t => {
  const calls = bridge(t, [
    send(3, 'select_prime', { prime: 97, other: 'discard' }), send(4, 'pause'),
    send(5, 'follow_day', { prime: 2 }), send(6, 'unknown'), send(7, 'select_prime', { prime: 2.1 }),
    status(403),
  ]);
  const executed = [];
  await connectInstrument(token, async command => {
    executed.push(command);
    if (command.name === 'pause') throw new Error('private details');
    return { running: true };
  }, new AbortController().signal);
  assert.deepEqual(executed, [{ name: 'select_prime', prime: 97 }, { name: 'pause' }, { name: 'follow_day' }]);
  assert.deepEqual(calls.slice(1).map(c => c.data.ack), [
    { id: 3, result: { running: true } }, { id: 4, result: { error: 'Instrument command failed' } },
    { id: 5, result: { running: true } }, { id: 6, result: { error: 'Unknown instrument command' } },
    { id: 7, result: { error: 'Invalid prime' } },
  ]);
});

test('terminal status and abort stop polling, including during retry backoff', async t => {
  const replies = [400, 403, 404, 409, 410].map(status);
  const calls = bridge(t, replies);
  for (let i = 0; i < 5; i++) {
    await connectInstrument(token, assert.fail, new AbortController().signal);
    assert.equal(calls.length, i + 1);
  }
  const controller = new AbortController();
  replies.push(status(503));
  const timer = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (done, ms) => {
    queueMicrotask(() => controller.abort());
    return timer(done, ms);
  });
  await connectInstrument(token, assert.fail, controller.signal);
  await connectInstrument(token, assert.fail, controller.signal);
  assert.equal(calls.length, 6);
});

test('an aborted long poll cannot execute a command', async t => {
  const controller = new AbortController();
  const execute = t.mock.fn();
  t.mock.method(globalThis, 'fetch', async () => {
    controller.abort();
    return send(1, 'next_prime');
  });
  await connectInstrument(token, execute, controller.signal);
  assert.equal(execute.mock.callCount(), 0);
});

const pairing = /^[A-Za-z0-9_-]{43}$/;
const commands = new Set(['get_state', 'select_prime', 'next_prime', 'follow_day', 'pause']);
const terminal = new Set([400, 403, 404, 409, 410]);
let tab;

// A pairing belongs to this tab only. Consume the fragment before loading
// the spectrum and keep it out of page history, storage and request URLs.
export function takePairing() {
  if (location.pathname !== '/' || location.search !== '?instrument' || !location.hash) return null;
  const fragment = location.hash;
  try {
    history.replaceState(history.state, '', '/?instrument');
  } catch {
    return null;
  }
  const token = fragment.slice('#instrument='.length);
  return fragment.startsWith('#instrument=') && pairing.test(token) ? token : null;
}

function wait(delay, signal) {
  return new Promise(resolve => {
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    const timer = setTimeout(done, delay);
    signal.addEventListener('abort', done, { once: true });
  });
}

async function dispatch({ name, prime }, execute) {
  if (!commands.has(name)) return { error: 'Unknown instrument command' };
  if (name === 'select_prime') {
    if (!Number.isSafeInteger(prime) || prime < 2) return { error: 'Invalid prime' };
    return execute({ name, prime });
  }
  return execute({ name });
}

export async function connectInstrument(token, execute, signal) {
  if (typeof token !== 'string' || !pairing.test(token) || signal.aborted) return;
  tab ??= crypto.randomUUID();
  const poll = JSON.stringify({ token, tab });
  let body = poll, lastId = 0, receipt, delay = 250;
  while (!signal.aborted) {
    let command;
    try {
      const response = await fetch('/instrument', {
        method: 'POST', mode: 'same-origin', redirect: 'error', credentials: 'omit',
        referrerPolicy: 'same-origin', cache: 'no-store', signal,
        headers: { 'Content-Type': 'application/json' }, body,
      });
      if (terminal.has(response.status) || signal.aborted) return;
      if (response.status === 204) {
        body = poll;
        delay = 250;
        continue;
      }
      if (response.status !== 200) throw new Error();
      command = await response.json();
    } catch {
      if (signal.aborted) return;
      await wait(delay, signal);
      delay = Math.min(5000, delay * 2);
      continue;
    }
    delay = 250;
    const id = command?.id;
    if (signal.aborted || !Number.isSafeInteger(id) || id < 1 || id < lastId) return;
    // There is only one outstanding command. A dropped acknowledgement
    // can cause redelivery, but must never advance the piano twice.
    if (id !== lastId) {
      lastId = id;
      try {
        const result = await dispatch(command, execute);
        if (!result || typeof result !== 'object' || Array.isArray(result) || !Object.keys(result).length) throw new Error();
        receipt = JSON.stringify({ token, tab, ack: { id, result } });
      } catch {
        const result = { error: 'Instrument command failed' };
        receipt = JSON.stringify({ token, tab, ack: { id, result } });
      }
    }
    body = receipt;
  }
}

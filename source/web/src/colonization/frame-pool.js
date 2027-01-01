import { transfers } from './frame-data.js';

// Each worker owns at most one outstanding frame. Even a slow first
// result cannot cause an unbounded queue or out-of-order presentation.
export function framePool(WorkerClass, count, init) {
  const slots = [], idle = [], queue = [];
  let stopped = false;
  function dispose() {
    stopped = true;
    for (const slot of slots) slot.worker.terminate();
    slots.length = queue.length = idle.length = 0;
  }
  function release(slot) {
    slot.context = slot.result = undefined;
    idle.push(slot);
  }
  function clear() {
    for (const slot of queue) {
      slot.context = undefined;
      if (slot.result) release(slot);
    }
    queue.length = 0;
  }
  try {
    for (let i = 0; i < count; i++) {
      const worker = new WorkerClass(), slot = { worker };
      slots.push(slot);
      worker.onerror = worker.onmessageerror = dispose;
      worker.onmessage = ({ data }) => {
        if (stopped) return;
        slot.buffers = data?.buffers;
        if (!slot.context) release(slot);
        else slot.result = data;
      };
      worker.postMessage(init);
    }
  } catch {
    dispose();
  }
  return {
    get ready() { return !stopped && queue.length + idle.length === count; },
    busy() { return !stopped && queue.length === count && !queue[0].result; },
    take() {
      if (!queue[0]?.result) return;
      const slot = queue.shift();
      const frame = { packet: slot.result, ...slot.context };
      release(slot);
      return frame;
    },
    submit(context, prepare) {
      const slot = idle.shift();
      slot.context = context;
      const packet = prepare(slot.buffers);
      slot.buffers = undefined;
      try {
        slot.worker.postMessage(packet, transfers(packet));
        queue.push(slot);
        return true;
      } catch {
        dispose();
        return false;
      }
    },
    clear, dispose,
  };
}

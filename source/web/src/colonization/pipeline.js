// Pull only the dependencies of the selected output. A pass may skip
// branches at run time. Even undefined results are shared until the next
// frame. Feedback (e.g. projected contacts -> pressure) crosses a frame
// boundary, never a recursion cycle.
export function frameGraph(passes, output) {
  const pending = Symbol('pending');
  const cache = new Map();
  return frame => {
    cache.clear();
    function read(key) {
      if (cache.has(key)) {
        const value = cache.get(key);
        if (value === pending) throw new Error('Circular frame dependency at ' + key);
        return value;
      }
      if (!Object.hasOwn(passes, key)) throw new Error('Unknown frame pass ' + key);
      cache.set(key, pending);
      const value = passes[key](frame, read);
      cache.set(key, value);
      return value;
    }
    return read(output);
  };
}

// Observe command completion at the next presentation opportunity.
// Never wait on the graphics thread or read pixels back into JavaScript.
export function gpuFence(gl) {
  let sync;
  function clear() {
    if (sync) gl.deleteSync(sync);
    sync = undefined;
  }
  return {
    submit() {
      if (!gl?.fenceSync) return;
      clear();
      sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    },
    busy() {
      if (!sync) return false;
      if (gl.clientWaitSync(sync, 0, 0) === gl.TIMEOUT_EXPIRED) return true;
      clear();
      return false;
    },
    clear,
  };
}

// A renderer with its own clock can use this lifetime without a second loop.
export function watchCanvas(canvas, { signal, resize, dispose }) {
  const observer = new ResizeObserver(() => {
    if (!signal.aborted) resize();
  });
  function release() {
    observer.disconnect();
    try {
      dispose();
    } finally {
      canvas.width = canvas.height = 0;
    }
  }
  if (signal.aborted) return release();
  signal.addEventListener('abort', release, { once: true });
  observer.observe(canvas);
}

// setup owns the drawing buffer and chooses whether to animate. A false
// return from draw leaves the stage idle until the next invalidation.
export function canvasStage({ signal, label, setup, cadence }) {
  signal.throwIfAborted();
  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', label);
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let frame = null, last = null, forced = true;

  function invalidate(force = false) {
    forced ||= force === true;
    if (frame === null && !signal.aborted && !document.hidden)
      frame = requestAnimationFrame(paint);
  }

  function pause() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = last = null;
    cadence?.reset();
  }

  function paint(time) {
    frame = null;
    if (signal.aborted || document.hidden) return pause();
    const urgent = forced || last === null || reduced.matches;
    if (cadence && !cadence.accept(time, urgent, renderer.busy?.(), renderer.pipelined)) {
      invalidate();
      return;
    }
    forced = false;
    const started = cadence && performance.now();
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return pause();
    const elapsed = last === null ? 0 : Math.max(0, (time - last) / 1000);
    last = time;
    // Keep absolute presentation time available for musical onsets even
    // when a slow frame requires a shorter numerical integration step.
    const more = renderer.draw({
      width, height, ratio: Math.min(2, globalThis.devicePixelRatio || 1),
      dark: dark.matches, reduced: reduced.matches, delta: Math.min(0.1, elapsed),
      ...(cadence && { elapsed }),
    }, time / 1000);
    cadence?.finish(performance.now() - started);
    if (more) invalidate();
    else {
      last = null;
      cadence?.reset();
    }
  }

  const renderer = setup(canvas, invalidate);
  const refresh = () => invalidate(true);
  watchCanvas(canvas, {
    signal, resize: refresh,
    dispose() {
      pause();
      renderer.dispose();
    },
  });
  dark.addEventListener('change', refresh, { signal });
  reduced.addEventListener('change', refresh, { signal });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
    else invalidate();
  }, { signal });
  invalidate();
  return canvas;
}

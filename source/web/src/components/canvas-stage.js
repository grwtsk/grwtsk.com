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
export function canvasStage({ signal, label, setup }) {
  signal.throwIfAborted();
  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', label);
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let frame = null, last = null;

  function invalidate() {
    if (frame === null && !signal.aborted && !document.hidden)
      frame = requestAnimationFrame(paint);
  }

  function pause() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = last = null;
  }

  function paint(time) {
    frame = null;
    if (signal.aborted || document.hidden) return pause();
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return pause();
    const delta = last === null ? 0 : Math.max(0, Math.min(0.1, (time - last) / 1000));
    last = time;
    // Keep absolute presentation time available for musical onsets even
    // when a slow frame requires a shorter numerical integration step.
    const more = renderer.draw({
      width, height, ratio: Math.min(2, globalThis.devicePixelRatio || 1),
      dark: dark.matches, reduced: reduced.matches, delta,
    }, time / 1000);
    if (more) invalidate();
    else last = null;
  }

  const renderer = setup(canvas, invalidate);
  watchCanvas(canvas, {
    signal, resize: invalidate,
    dispose() {
      pause();
      renderer.dispose();
    },
  });
  dark.addEventListener('change', invalidate, { signal });
  reduced.addEventListener('change', invalidate, { signal });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
    else invalidate();
  }, { signal });
  invalidate();
  return canvas;
}

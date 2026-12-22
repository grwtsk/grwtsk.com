// Only the logo starts or pauses playback. The canvas takes no input.
export function createControls(chamber) {
  const { lifetime: signal } = chamber;
  const observer = new ResizeObserver(chamber.view.paint);
  observer.observe(chamber.field);
  function pause() {
    if (chamber.time.running) chamber.transport.pause();
  }
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) pause();
    },
    { signal },
  );
  window.addEventListener('pagehide', pause, { signal });
  function destroy() {
    observer.disconnect();
    pause();
    chamber.view.cancelPaint();
    clearTimeout(chamber.synth.stopTimer);
    chamber.score.dispose();
    if (chamber.synth.audio && chamber.synth.audio.state !== 'closed')
      chamber.synth.audio.close().catch(() => {});
  }
  chamber.echoes.open();
  chamber.crests.cursor = 2;
  chamber.view.refresh();
  return { destroy };
}

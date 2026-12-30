// Only explicit gestures identify a bud. The pointer selects the
// frontmost silhouette. Keys aim at the corresponding point on the
// aperture, using the last committed projection, never a forecast.
const directions = new Map([
  ['ArrowRight', [1, 0]], ['ArrowLeft', [-1, 0]],
  ['ArrowUp', [0, -1]], ['ArrowDown', [0, 1]],
]);

export function gestureReader(renderer, observe) {
  let stroke, last;
  return (event, width, height, radius) => {
    if (!event.isTrusted || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.type === 'keydown') {
      const direction = directions.get(event.key);
      if (!direction || event.repeat || !(radius > 0)) return;
      const [dx, dy] = direction, sense = event.shiftKey ? -1 : 1;
      let closest = Infinity, node;
      for (const dot of renderer.visible()) {
        const x = dot.x - width / 2, y = dot.y - height / 2;
        if ((x * dx + y * dy) * sense <= 0) continue;
        const d = (x - sense * radius * dx) ** 2 + (y - sense * radius * dy) ** 2;
        if (d < closest) { closest = d; node = dot.node; }
      }
      if (node !== undefined) observe(node);
      return;
    }
    if (!event.isPrimary) return;
    if (event.type === 'pointerdown' && event.button === 0) {
      stroke = event.pointerId;
      last = undefined;
    } else if (stroke !== event.pointerId) return;
    else if (event.type !== 'pointermove' || !(event.buttons & 1)) {
      stroke = undefined;
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const node = renderer.pick(event.clientX - rect.left, event.clientY - rect.top);
    if (node !== undefined && node !== last) observe(node);
    last = node;
  };
}

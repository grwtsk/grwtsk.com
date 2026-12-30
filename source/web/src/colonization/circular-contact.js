import { focusCircle } from './circle.js';

// Center on the canvas, even when the viewport includes a footer.
// Without a camera the projection is orthographic.
export const circleRadius = (frame, camera, scale) =>
  (frame.focusCircle ?? focusCircle(frame, camera, scale)).pixels;

// A projected disc is in contact up to and including external tangency.
export function touches(x, y, r, radius) {
  return x * x + y * y <= (r + radius) ** 2;
}

// Track only silhouettes present in the rendered frame. A dot that
// disappears through clipping or during rewind also ends its contact.
export function circleContacts() {
  let previous = new Map(), width, height;
  return (bounds, dots, silent = false) => {
    const resized = width !== bounds.width || height !== bounds.height;
    ({ width, height } = bounds);
    const triggerRadius = circleRadius(bounds);
    const levels = new Map(), entered = [], exited = [];
    for (const { node, x, y, radius } of dots) {
      const dx = x - width / 2, dy = y - height / 2;
      if (!triggerRadius || !touches(dx, dy, radius, triggerRadius)) continue;
      // Use the projected center for loudness, the full disc for contact.
      // The Gaussian keeps grazing buds audible beyond the boundary.
      levels.set(node, 2 ** (-2 * (dx * dx + dy * dy) / (triggerRadius * triggerRadius)));
      if (!silent && !resized && !previous.has(node)) entered.push(node);
    }
    for (const node of previous.keys()) if (!levels.has(node)) exited.push(node);
    previous = levels;
    // Canvas draws by depth. Match WebGL's node order for simultaneous notes.
    return { entered: entered.sort((a, b) => a - b), exited, levels };
  };
}

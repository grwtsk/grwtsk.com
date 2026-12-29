// The invisible contact square is centered on the canvas, in CSS pixels.
export const squareSide = ({ width, height }) => 0.13 * Math.min(width, height);

export function touches(x, y, r, half) {
  const dx = Math.max(0, Math.abs(x) - half);
  const dy = Math.max(0, Math.abs(y) - half);
  return dx * dx + dy * dy <= r * r;
}

// Track only silhouettes present in the rendered frame. A dot that
// disappears through clipping or during rewind also ends its contact.
export function squareContacts() {
  let previous = new Map(), width, height;
  return (bounds, dots, silent = false) => {
    const resized = width !== bounds.width || height !== bounds.height;
    ({ width, height } = bounds);
    const half = squareSide(bounds) / 2;
    const levels = new Map(), entered = [], exited = [];
    for (const { node, x, y, radius } of dots) {
      const dx = x - width / 2, dy = y - height / 2;
      if (!half || !touches(dx, dy, radius, half)) continue;
      // Use the projected center for loudness, the full disc for contact.
      // A Gaussian keeps even grazing buds audible beyond the corners.
      levels.set(node, 2 ** (-2 * (dx * dx + dy * dy) / (half * half)));
      if (!silent && !resized && !previous.has(node)) entered.push(node);
    }
    for (const node of previous.keys()) if (!levels.has(node)) exited.push(node);
    previous = levels;
    // Canvas draws by depth. Match WebGL's node order for simultaneous notes.
    return { entered: entered.sort((a, b) => a - b), exited, levels };
  };
}

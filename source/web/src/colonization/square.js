// CSS pixels throughout. The same side length sets the overlay and its hit area.
export const squareSide = ({ width, height }) => 0.13 * Math.min(width, height);

function touches(x, y, r, half) {
  const dx = Math.max(0, Math.abs(x) - half);
  const dy = Math.max(0, Math.abs(y) - half);
  return dx * dx + dy * dy <= r * r;
}

// Track only silhouettes present in the rendered frame. A dot that
// disappears through clipping or during rewind also ends its contact.
export function squareContacts() {
  let previous = new Set(), width, height;
  return (bounds, dots, silent = false) => {
    const resized = width !== bounds.width || height !== bounds.height;
    ({ width, height } = bounds);
    const half = squareSide(bounds) / 2;
    const touching = new Set(), entered = [], exited = [];
    for (const { node, x, y, radius } of dots) {
      if (!touches(x - width / 2, y - height / 2, radius, half)) continue;
      touching.add(node);
      if (!silent && !resized && !previous.has(node)) entered.push(node);
    }
    for (const node of previous) if (!touching.has(node)) exited.push(node);
    previous = touching;
    // Canvas draws by depth. Match WebGL's node order for simultaneous notes.
    return { entered: entered.sort((a, b) => a - b), exited };
  };
}

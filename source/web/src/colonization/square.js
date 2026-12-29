// CSS pixels throughout. The same side length sets the overlay and its hit area.
export const squareSide = ({ width, height }) => 0.13 * Math.min(width, height);

function touches(x, y, r, half) {
  const dx = Math.max(0, Math.abs(x) - half);
  const dy = Math.max(0, Math.abs(y) - half);
  return dx * dx + dy * dy <= r * r;
}

// Two outside samples can span a whole contact during a fast turn.
// Check the straight sides and round corners of the swept disc, allowing
// the projected radius to grow linearly between frames.
function crossed(a, x, y, r, half) {
  const limit = half + Math.max(a.r, r);
  if (Math.min(a.x, x) > limit || Math.max(a.x, x) < -limit ||
      Math.min(a.y, y) > limit || Math.max(a.y, y) < -limit) return false;
  const dx = x - a.x, dy = y - a.y, dr = r - a.r;
  const at = t => t > 0 && t < 1 && touches(a.x + dx * t, a.y + dy * t, a.r + dr * t, half);
  const speed2 = dx * dx + dy * dy - dr * dr;
  for (const edge of [-half, half]) {
    if (at((edge - a.x) / dx) || at((edge - a.y) / dy)) return true;
    // Minimize squared corner distance minus squared radius.
    if (speed2 > 0) for (const other of [-half, half]) {
      if (at(((edge - a.x) * dx + (other - a.y) * dy + a.r * dr) / speed2)) return true;
    }
  }
  return false;
}

export function squareContacts() {
  // The renderer recycles and sorts its projection objects. Keep independent
  // coordinates by node, and discard continuity across clipping or resizing.
  const history = [];
  let frame = 0, width, height;
  return (bounds, dots, silent = false) => {
    const resized = width !== bounds.width || height !== bounds.height;
    ({ width, height } = bounds);
    const half = squareSide(bounds) / 2;
    const entries = [];
    frame++;
    for (const dot of dots) {
      const { node, radius: r } = dot;
      const x = dot.x - width / 2, y = dot.y - height / 2;
      const hit = touches(x, y, r, half);
      const prev = history[node] ??= {};
      const seen = prev.frame === frame - 1;
      if (!silent && !resized && !(seen && prev.hit) &&
          (hit || (seen && crossed(prev, x, y, r, half)))) entries.push(node);
      prev.frame = frame;
      prev.hit = hit;
      prev.x = x;
      prev.y = y;
      prev.r = r;
    }
    // Canvas draws by depth. Match WebGL's node order for simultaneous notes.
    return entries.sort((a, b) => a - b);
  };
}

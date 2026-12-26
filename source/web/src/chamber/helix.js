// Local coordinates are rebased at each audible crossing. One turn has
// unit radius and pitch 1/φ. The camera moves down its axis, off center.
export const phi = (1 + Math.sqrt(5)) / 2;
export const pitch = 1 / phi;
export const tau = 2 * Math.PI;
export const opacity = depth => phi ** (-1.6 * Math.abs(depth));
const length = Math.hypot(tau, pitch);

// n and b measure displacement along the outward normal and binormal.
// Axial translation by one pitch is exactly the next revolution.
export function helix(t, n = 0, b = 0) {
  const a = tau * t, s = Math.sin(a), c = Math.cos(a);
  return [
    (1 + n) * s - b * pitch * c / length,
    -(1 + n) * c - b * pitch * s / length,
    pitch * t + b * tau / length,
  ];
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = a => a.map(x => x / Math.hypot(...a));
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
];

const distance = 3.7 * pitch;
const forward = unit([-0.46, 0.21, distance]);
const right = unit(cross([0, 1, 0], forward));
const down = cross(forward, right);

// Perspective with an oblique line of sight. The focal length is in CSS
// pixels. The same three rows drive the GPU, fallback, and hit testing.
export function camera(width, height, turn, progress, reduced = false) {
  const travel = reduced ? 0 : 0.5 - progress;
  const roll = reduced ? 0 : tau * ((turn + progress) % 88) / 88;
  const eye = [0.46, -0.21, -distance - pitch * travel];
  const c = Math.cos(roll), s = Math.sin(roll);
  const f = distance * Math.min(width, height) / (2 * phi);
  function row(axis) { return [...axis, -dot(axis, eye)]; }
  const x = row(right.map((v, i) => f * (c * v - s * down[i])));
  const y = row(right.map((v, i) => f * (s * v + c * down[i])));
  return { x, y, z: row(forward), eye, width, height, travel, roll };
}

export const near = 0.1;
export function project(view, point, offset = 0) {
  const coord = row => dot(row, point) + row[3] + offset * pitch * row[2];
  const z = coord(view.z);
  if (z <= near) return null;
  return { x: coord(view.x) / z, y: coord(view.y) / z, z };
}

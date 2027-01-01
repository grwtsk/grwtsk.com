// Pressure follows the tangent at the undeformed bud.
export function terminalDirection({ nodes, limbs, roots }, i, out, j = 0) {
  const { position, parent } = nodes[i];
  const from = limbs[i - roots]?.control2 ?? nodes[parent].position;
  const x = position[0] - from[0], y = position[1] - from[1], z = position[2] - from[2];
  const length = Math.hypot(x, y, z) || 1;
  out[j] = x / length;
  out[j + 1] = y / length;
  out[j + 2] = z / length;
}

// Minimize the sum of squared differences of neighboring displacements.
// A tree admits exact elimination in reverse birth order and a forward
// substitution. Root and bud positions are boundary data. The topology
// never changes, so the diagonal factors only need to be computed once.
export function junctions({ nodes, roots }, prepare) {
  const inverse = new Float64Array(nodes.length);
  for (let i = nodes.length - 1; i >= roots; i--) {
    if (inverse[i]) inverse[i] = 1 / (1 + inverse[i]);
    inverse[nodes[i].parent] += 1 - inverse[i];
  }
  if (prepare) return prepare(nodes, roots, inverse);
  return offsets => {
    for (let i = roots; i < nodes.length; i++) {
      if (inverse[i]) offsets.fill(0, 3 * i, 3 * i + 3);
    }
    for (let i = nodes.length - 1; i >= roots; i--) {
      const parent = nodes[i].parent;
      if (parent < roots) continue;
      const ratio = inverse[i] || 1;
      for (let k = 0; k < 3; k++) offsets[3 * parent + k] += ratio * offsets[3 * i + k];
    }
    for (let i = roots; i < nodes.length; i++) {
      if (!inverse[i]) continue;
      const parent = nodes[i].parent;
      for (let k = 0; k < 3; k++)
        offsets[3 * i + k] = inverse[i] * (offsets[3 * i + k] + offsets[3 * parent + k]);
    }
  };
}

// Transport each original joint once per flow version. Every incident
// curve uses the same derivative, including where several children meet.
export function mappedCurves({ nodes, limbs, roots }) {
  const positions = new Float64Array(3 * nodes.length);
  const incoming = new Float64Array(3 * nodes.length);
  const opposite = [0, 0, 0], plus = [0, 0, 0], minus = [0, 0, 0];
  const start = [0, 0, 0], end = [0, 0, 0], control1 = [0, 0, 0], control2 = [0, 0, 0];
  const cubic = { start, control1, control2, end }, straight = { start, end };
  let flow, offsets;

  function tangent(point, handle, i, neighbor) {
    if (offsets) {
      // Add the change in chord scaled by the joint's Fibonacci handle
      // ratio. At forks the incoming chord defines the common tangent.
      const other = nodes[neighbor].position;
      let length2 = 0, span2 = 0;
      for (let j = 0; j < 3; j++) {
        length2 += (handle[j] - point[j]) ** 2;
        span2 += (other[j] - point[j]) ** 2;
      }
      const ratio = span2 ? Math.sqrt(length2 / span2) : 0;
      for (let j = 0; j < 3; j++)
        plus[j] = handle[j] - point[j] + ratio * (offsets[3 * neighbor + j] - offsets[3 * i + j]);
      return;
    }
    // For a continuous spatial map use a centered difference.
    for (let j = 0; j < 3; j++) opposite[j] = 2 * point[j] - handle[j];
    flow.map(handle, plus);
    flow.map(opposite, minus);
    for (let j = 0; j < 3; j++) plus[j] = (plus[j] - minus[j]) / 2;
  }

  function refresh(next) {
    flow = next;
    offsets = next.offsets;
    for (let i = 0; i < nodes.length; i++) {
      const point = nodes[i].position;
      if (!offsets) flow.map(point, plus);
      for (let j = 0; j < 3; j++)
        positions[3 * i + j] = offsets ? point[j] + offsets[3 * i + j] : plus[j];
      if (i < roots || !limbs[i - roots].control2) continue;
      tangent(point, limbs[i - roots].control2, i, nodes[i].parent);
      for (let j = 0; j < 3; j++) incoming[3 * i + j] = plus[j];
    }
  }

  // Reuse the scratch vectors. The caller immediately packs each result.
  function read(i) {
    const child = roots + i, parent = nodes[child].parent;
    const limb = limbs[i];
    for (let j = 0; j < 3; j++) {
      start[j] = positions[3 * parent + j];
      end[j] = positions[3 * child + j];
    }
    if (!limb.control1 || !limb.control2) return straight;
    const joint = parent >= roots && limbs[parent - roots].control2;
    if (!joint) tangent(limb.start, limb.control1, parent, child);
    for (let j = 0; j < 3; j++) {
      control1[j] = start[j] + (joint ? -incoming[3 * parent + j] : plus[j]);
      control2[j] = end[j] + incoming[3 * child + j];
    }
    return cubic;
  }
  return { positions, refresh, read };
}

// Write the left part of a cubic split at t. Its two controls and tip
// are the left diagonal of de Casteljau's interpolation triangle.
export function writeCurve({ start, control1, control2, end }, t, xyz, handles, offset) {
  if (t === 1 && control1 && control2) {
    for (let j = 0; j < 3; j++) {
      handles[offset + j] = control1[j];
      handles[offset + j + 3] = control2[j];
      xyz[offset + j + 3] = end[j];
    }
    return;
  }
  for (let j = 0; j < 3; j++) {
    const a = start[j], d = end[j], k = offset + j;
    if (!control1 || !control2) {
      // A straight segment has its controls at the two trisection points.
      const length = (d - a) * t;
      handles[k] = a + length / 3;
      handles[k + 3] = a + 2 * length / 3;
      xyz[k + 3] = t === 1 ? d : a + length;
      continue;
    }
    const b = control1[j], c = control2[j];
    const ab = a + (b - a) * t, bc = b + (c - b) * t, cd = c + (d - c) * t;
    const abc = ab + (bc - ab) * t, bcd = bc + (cd - bc) * t;
    handles[k] = ab;
    handles[k + 3] = abc;
    xyz[k + 3] = abc + (bcd - abc) * t;
  }
}

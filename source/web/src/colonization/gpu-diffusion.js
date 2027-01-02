// One workgroup per line. The dense lattice has at most 47 cells per
// axis before padding. Unused lanes and the two halo entries stay zero.
// Preserve all four [1, 4, 1] / 6 steps without intermediate global writes.
export const heat = `
var<workgroup> heatA: array<vec4f, 66>;
var<workgroup> heatB: array<vec4f, 66>;

fn heatStep(lo: vec4f, mid: vec4f, hi: vec4f) -> vec4f {
  return (lo + 4.0 * mid + hi) * (1.0 / 6.0);
}

fn heatLine(lane: u32, base: u32, stride: u32, count: u32, fromGrid: bool) {
  let i = lane + 1u;
  let at = base + lane * stride;
  if (lane < count) {
    if (fromGrid) { heatA[i] = grid[at]; }
    else { heatA[i] = scratch[at]; }
  }
  workgroupBarrier();
  if (lane < count) { heatB[i] = heatStep(heatA[i - 1u], heatA[i], heatA[i + 1u]); }
  workgroupBarrier();
  if (lane < count) { heatA[i] = heatStep(heatB[i - 1u], heatB[i], heatB[i + 1u]); }
  workgroupBarrier();
  if (lane < count) { heatB[i] = heatStep(heatA[i - 1u], heatA[i], heatA[i + 1u]); }
  workgroupBarrier();
  if (lane < count) {
    let value = heatStep(heatB[i - 1u], heatB[i], heatB[i + 1u]);
    if (fromGrid) { scratch[at] = value; }
    else { grid[at] = value; }
  }
}

@compute @workgroup_size(64)
fn heatX(@builtin(workgroup_id) row: vec3u, @builtin(local_invocation_index) lane: u32) {
  let n = params.dims;
  heatLine(lane, row.x * n.x, 1u, n.x, true);
}

@compute @workgroup_size(64)
fn heatY(@builtin(workgroup_id) row: vec3u, @builtin(local_invocation_index) lane: u32) {
  let n = params.dims;
  let base = row.x % n.x + (row.x / n.x) * n.x * n.y;
  heatLine(lane, base, n.x, n.y, false);
}

@compute @workgroup_size(64)
fn heatZ(@builtin(workgroup_id) row: vec3u, @builtin(local_invocation_index) lane: u32) {
  let n = params.dims;
  heatLine(lane, row.x, n.x * n.y, n.z, true);
}
`;

// The grid and exterior powers share the same white reference. Carry
// signed contributions through the cubic gather before detecting energy.
export const diffusion = `
fn fieldBasis(t: f32) -> vec4f {
  let u = 1.0 - t;
  return vec4f(u * u * u, 4.0 + t * t * (3.0 * t - 6.0),
               4.0 + u * u * (3.0 * u - 6.0), t * t * t) / 6.0;
}

fn sampleField(p: vec3f) -> vec4f {
  let xyz = p * params.scale;
  let cell = vec3i(floor(xyz));
  let t = xyz - floor(xyz);
  let wx = fieldBasis(t.x);
  let wy = fieldBasis(t.y);
  let wz = fieldBasis(t.z);
  let n = vec3i(params.dims);
  let corner = cell - vec3i(params.origin) - vec3i(1);
  let lo = max(vec3i(0), -corner);
  let hi = min(vec3i(4), n - corner);
  var rgb = vec3f(0.0);
  if (all(lo < hi)) {
    for (var z = lo.z; z < hi.z; z++) {
      for (var y = lo.y; y < hi.y; y++) {
        let base = ((corner.z + z) * n.y + corner.y + y) * n.x + corner.x;
        let yz = wz[z] * wy[y];
        if (lo.x == 0 && hi.x == 4) {
          rgb += yz * (scratch[base].rgb * wx.x + scratch[base + 1].rgb * wx.y +
                       scratch[base + 2].rgb * wx.z + scratch[base + 3].rgb * wx.w);
        } else {
          // Clip partial rows at the edge without extending the last voxel.
          for (var x = lo.x; x < hi.x; x++) {
            rgb += (yz * wx[x]) * scratch[base + x].rgb;
          }
        }
      }
    }
  }
  if (params.outer > 0u && any(abs(xyz) >= vec3f(10.0))) {
    rgb += exterior(cell, t);
  }
  rgb = max(rgb, vec3f(0.0));
  let luminance = 0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b;
  let energy = sqrt((0.18 + luminance) / (1.0 + luminance));
  let peak = max(rgb.r, max(rgb.g, rgb.b));
  let span = peak - min(rgb.r, min(rgb.g, rgb.b));
  if (span > 0.0) {
    let grey = vec3f(luminance);
    rgb = grey + sqrt(peak / span) * (rgb - grey);
  }
  return vec4f(energy, rgb);
}
`;

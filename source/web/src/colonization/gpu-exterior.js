// Round the allocation up to 64 entries. Even the last partial group
// stores masks for all 512 blocks, eight per lane. No per-frame clear.
export const outsideStride = 320;
export const exterior = /* wgsl */ `
struct Outside {
  cell: vec3i,
  power: vec3f,
  taps: array<f32, 54>,
  masks: array<vec2u, 8>,
}
@group(0) @binding(11) var<storage, read_write> sparse: array<Outside>;

// Each group builds an independent 64-bit mask for every eight-cell
// block. Workgroup memory starts at zero. Only the index wraps.
var<workgroup> outsideBits: array<atomic<u32>, 1024>;

fn outsideBucket(p: vec3i) -> u32 {
  let b = vec3u(p & vec3i(7));
  return b.x + 8u * b.y + 64u * b.z;
}

// Convolve the four deposition weights with four [1,4,1]/6 heat
// steps. Three zero taps on either side cover partial receiver rows.
fn spreadAxis(i: u32, start: u32, t: f32) {
  let w = fieldBasis(t);
  var taps: array<f32, 18>;
  for (var j = 0; j < 4; j++) { taps[3 + j] = w[j]; }
  for (var n = 4; n < 12; n += 2) {
    for (var j = n + 4; j >= 3; j--) {
      taps[j] = (taps[j - 2] + 4.0 * taps[j - 1] + taps[j]) / 6.0;
    }
  }
  for (var j = 0u; j < 18u; j++) { sparse[i].taps[start + j] = taps[j]; }
}

@compute @workgroup_size(64)
fn spreadOutside(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  let lane = i & 63u;
  if (i < params.outer) {
    let term = terms[params.dense + i];
    let cell = vec3i(floor(term.p));
    let t = term.p - floor(term.p);
    sparse[i].cell = cell;
    sparse[i].power = termPower(term);
    spreadAxis(i, 0u, t.x);
    spreadAxis(i, 18u, t.y);
    spreadAxis(i, 36u, t.z);

    let lo = (cell - vec3i(7)) >> vec3u(3u);
    let hi = (cell + vec3i(7)) >> vec3u(3u);
    for (var x = lo.x; x <= hi.x; x++) {
      for (var y = lo.y; y <= hi.y; y++) {
        for (var z = lo.z; z <= hi.z; z++) {
          let b = outsideBucket(vec3i(x, y, z));
          atomicOr(&outsideBits[2u * b + lane / 32u], 1u << (lane & 31u));
        }
      }
    }
  }
  workgroupBarrier();
  for (var j = 0u; j < 8u; j++) {
    let k = 2u * (8u * lane + j);
    sparse[i].masks[j] = vec2u(atomicLoad(&outsideBits[k]), atomicLoad(&outsideBits[k + 1u]));
  }
}

fn outsideGather(i: u32, j: i32, w: vec4f) -> f32 {
  return dot(w, vec4f(sparse[i].taps[j], sparse[i].taps[j + 1],
                      sparse[i].taps[j + 2], sparse[i].taps[j + 3]));
}

fn exterior(cell: vec3i, t: vec3f) -> vec3f {
  let b = outsideBucket(cell >> vec3u(3u));
  let wx = fieldBasis(t.x);
  let wy = fieldBasis(t.y);
  let wz = fieldBasis(t.z);
  var rgb = vec3f(0.0);
  // Read set bits in term order, independent of the order of atomic writes.
  for (var base = 0u; base < params.outer; base += 64u) {
    let bits = sparse[base + b / 8u].masks[b & 7u];
    for (var h = 0u; h < 2u; h++) {
      var mask = bits[h];
      while (mask != 0u) {
        let i = base + 32u * h + countTrailingZeros(mask);
        mask &= mask - 1u;
        let d = cell - sparse[i].cell;
        if (any(abs(d) > vec3i(7))) { continue; }
        let w = outsideGather(i, d.x + 7, wx) * outsideGather(i, d.y + 25, wy)
              * outsideGather(i, d.z + 43, wz);
        rgb += w * sparse[i].power;
      }
    }
  }
  return rgb;
}
`;
